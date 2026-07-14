import { describe, expect, it } from "vitest";
import { handleProcessRequest } from "@/app/api/process/route";
import { REQUIRED_HEADERS } from "@/lib/csv";

const filename = Buffer.from("synthetic.csv").toString("base64url");
const row = ["SYN-1", "Ada", "Synthetic", "ada@example.com", "+12025550100", "Example Labs", "Operator", "lead", "owner@example.org", "2026-01-02T03:04:05Z", "US"].join(",");
const csv = new TextEncoder().encode(`${REQUIRED_HEADERS.join(",")}\n${row}\n`);

function request(body: BodyInit, overrides: Record<string, string | undefined> = {}) {
  const headers = new Headers({
    host: "127.0.0.1:3000",
    origin: "http://127.0.0.1:3000",
    "content-type": "text/csv; charset=utf-8",
    "x-source-filename-b64": filename,
  });
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) headers.delete(name); else headers.set(name, value);
  }
  return new Request("http://127.0.0.1:3000/api/process", {
    method: "POST",
    headers,
    body,
  });
}

const errorCode = async (body: BodyInit, overrides: Record<string, string | undefined> = {}) => {
  const response = await handleProcessRequest(request(body, overrides));
  return { status: response.status, json: await response.json() };
};

describe("POST processing seam", () => {
  it("returns a complete successful package without cache or CORS", async () => {
    const response = await handleProcessRequest(request(csv), () => new Date("2026-07-11T12:00:00.000Z"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    const json = await response.json();
    expect(json.result).toMatchObject({ sourceRows: 1, acceptedRows: 1, rejectedRows: 0 });
    expect(Buffer.from(json.outputs.northstarImportCsvBase64, "base64").toString("utf8")).toContain("+12025550100");
  });

  it("enforces filename, type, and size precedence", async () => {
    const response = await handleProcessRequest(request(csv, {
      "x-source-filename-b64": "bad=",
      "content-type": "application/json",
      "content-length": "1048577",
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "FILE_NAME_INVALID", message: "The file could not be processed." } });
  });

  it.each([
    ["FILE_NAME_INVALID", csv, { "x-source-filename-b64": "bad=" }],
    ["FILE_TYPE_INVALID", csv, { "content-type": "application/json" }],
    ["FILE_TOO_LARGE", csv, { "content-length": "1048577" }],
    ["FILE_EMPTY", new Uint8Array(), {}],
    ["FILE_NUL_BYTE", new Uint8Array([0, 0xff]), {}],
    ["FILE_INVALID_UTF8", new Uint8Array([0xff]), {}],
    ["FILE_MALFORMED_CSV", new TextEncoder().encode(`${REQUIRED_HEADERS.join(",")}\n"unterminated`), {}],
    ["FILE_RAGGED_RECORD", new TextEncoder().encode(`${REQUIRED_HEADERS.join(",")}\n${row},extra`), {}],
    ["HEADER_BLANK", new TextEncoder().encode(`,${REQUIRED_HEADERS.join(",")}\n,${row}`), {}],
    ["HEADER_DUPLICATE", new TextEncoder().encode(`${[...REQUIRED_HEADERS.slice(0, -1), "Contact ID"].join(",")}\n${row}`), {}],
    ["HEADER_MISSING", new TextEncoder().encode(`${REQUIRED_HEADERS.slice(0, -1).join(",")}\n${row.split(",").slice(0, -1).join(",")}`), {}],
    ["FILE_NO_DATA_ROWS", new TextEncoder().encode(REQUIRED_HEADERS.join(",")), {}],
    ["FILE_TOO_MANY_ROWS", new TextEncoder().encode(`${REQUIRED_HEADERS.join(",")}\n${Array(1001).fill(row).join("\n")}`), {}],
  ])("returns file code %s through the route seam", async (code, body, overrides) => {
    expect(await errorCode(body as BodyInit, overrides)).toEqual({
      status: 400,
      json: { error: { code, message: "The file could not be processed." } },
    });
  });

  it.each([
    ["filename before type/size", csv, { "x-source-filename-b64": "bad=", "content-type": "application/json", "content-length": "1048577" }, "FILE_NAME_INVALID"],
    ["type before size", csv, { "content-type": "application/json", "content-length": "1048577" }, "FILE_TYPE_INVALID"],
    ["size before empty", new Uint8Array(), { "content-length": "1048577" }, "FILE_TOO_LARGE"],
    ["NUL before UTF-8", new Uint8Array([0xff, 0]), {}, "FILE_NUL_BYTE"],
    ["ragged before blank header", new TextEncoder().encode(`,${REQUIRED_HEADERS.join(",")}\n${row}`), {}, "FILE_RAGGED_RECORD"],
    ["blank before duplicate/missing", new TextEncoder().encode(`,Contact ID,Contact ID,${REQUIRED_HEADERS.slice(3, -1).join(",")}\n${Array(10).fill("x").join(",")}`), {}, "HEADER_BLANK"],
    ["duplicate before missing", new TextEncoder().encode(`Contact ID,Contact ID,${REQUIRED_HEADERS.slice(2, -1).join(",")}\n${Array(10).fill("x").join(",")}`), {}, "HEADER_DUPLICATE"],
    ["missing before no data", new TextEncoder().encode(REQUIRED_HEADERS.slice(0, -1).join(",")), {}, "HEADER_MISSING"],
  ])("applies meaningful first-file-error collision: %s", async (_name, body, overrides, code) => {
    expect((await errorCode(body as BodyInit, overrides)).json).toEqual({
      error: { code, message: "The file could not be processed." },
    });
  });

  it("rejects foreign Host or Origin without source detail", async () => {
    const response = await handleProcessRequest(request(csv, { origin: "http://evil.example" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code: "REQUEST_REJECTED", message: "The request was rejected." } });
  });

  it.each([
    [undefined, "http://127.0.0.1:3000"],
    ["127.0.0.1:3000", undefined],
    ["localhost:3000", "http://127.0.0.1:3000"],
    ["127.0.0.1:3000", "http://localhost:3000"],
  ])("rejects missing/foreign Host-Origin exactly", async (host, origin) => {
    const response = await handleProcessRequest(request(csv, { host, origin }));
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('{"error":{"code":"REQUEST_REJECTED","message":"The request was rejected."}}');
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("maps unexpected failures to one generic non-row-bearing error", async () => {
    const response = await handleProcessRequest(request(csv), () => new Date(), () => { throw new Error("secret row value"); });
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).toBe('{"error":{"code":"INTERNAL_PROCESSING_ERROR","message":"The file could not be processed."}}');
    expect(text).not.toContain("secret row value");
  });
});
