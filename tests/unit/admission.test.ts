import { describe, expect, it } from "vitest";
import {
  FileFailure,
  assertSameOrigin,
  parseContentType,
  parseFilenameHeader,
  readBoundedBody,
} from "@/lib/admission";

const b64url = (value: string) =>
  Buffer.from(value, "utf8").toString("base64url");

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as FileFailure).code;
  }
  return undefined;
};

describe("admission grammar", () => {
  it("resolves project modules through the @ alias and accepts the exact filename forms", () => {
    expect(parseFilenameHeader(b64url("synthetic.csv"))).toBe("synthetic.csv");
    expect(parseFilenameHeader(b64url("SYNTHETIC.CSV"))).toBe("SYNTHETIC.CSV");
  });

  it("accepts a filename at the exact 128-code-point boundary", () => {
    const name = `${"a".repeat(124)}.csv`;
    expect(Array.from(name)).toHaveLength(128);
    expect(parseFilenameHeader(b64url(name))).toBe(name);
  });

  it.each([
    ["missing", null], ["padding", "YQ=="], ["outside alphabet", "YWJj+g"],
    ["encoded length modulo four is one", "a"], ["noncanonical/decode failure", "AB"],
    ["invalid UTF-8", "_w"], ["over 128 code points", b64url(`${"a".repeat(125)}.csv`)],
    ["dot", b64url(".")], ["dot-dot", b64url("..")], ["slash", b64url("a/b.csv")],
    ["backslash", b64url("a\\b.csv")], ["C0", b64url("a\u001fcsv.csv")],
    ["DEL", b64url("a\u007fcsv.csv")], ["wrong extension", b64url("a.txt")],
  ])("rejects filename class %s", (_name, value) => {
    expect(codeOf(() => parseFilenameHeader(value))).toBe("FILE_NAME_INVALID");
  });

  it.each(["", "=", "YQ=", "a", "***", b64url("."), b64url(".."), b64url("a/b.csv"), b64url("a\\b.csv"), b64url("a.txt"), b64url("a\u0000.csv"), b64url(`${"é".repeat(129)}.csv`)])(
    "rejects invalid filename header %j",
    (value) => expect(codeOf(() => parseFilenameHeader(value))).toBe("FILE_NAME_INVALID"),
  );

  it("rejects invalid UTF-8 in the filename header", () => {
    expect(codeOf(() => parseFilenameHeader("_w"))).toBe("FILE_NAME_INVALID");
  });

  it.each([
    "text/csv",
    "TEXT/CSV",
    "text/csv; charset=utf-8",
    "Text/Csv; Charset=UTF-8",
  ])("accepts content type %s", (value) => expect(parseContentType(value)).toBe(true));

  it.each([
    "",
    "application/csv",
    "text/csv; charset=utf-16",
    "text/csv; charset=utf-8; x=y",
    "text/csv; charset=\"utf-8\"",
    "text/csv; charset",
  ])("rejects content type %j", (value) =>
    expect(codeOf(() => parseContentType(value))).toBe("FILE_TYPE_INVALID"),
  );

  it.each([
    null, "text/plain", "text/csv; boundary=x", "text/csv; charset=utf-8; charset=utf-8",
    "text/csv; charset=utf-8;", "text/csv, text/plain", "text/csv; charset = utf-8",
  ])("rejects exact content-type class %j", (value) =>
    expect(codeOf(() => parseContentType(value))).toBe("FILE_TYPE_INVALID"),
  );
});

describe("request boundary", () => {
  it("enforces exact same origin", () => {
    expect(() => assertSameOrigin("127.0.0.1:3000", "http://127.0.0.1:3000")).not.toThrow();
    expect(() => assertSameOrigin("localhost:3000", "http://127.0.0.1:3000")).toThrow(FileFailure);
    expect(() => assertSameOrigin("127.0.0.1:3000", "http://evil.example")).toThrow(FileFailure);
  });

  it.each([
    [null, "http://127.0.0.1:3000"], ["127.0.0.1:3000", null],
    ["localhost:3000", "http://127.0.0.1:3000"],
    ["127.0.0.1:3000", "http://localhost:3000"],
  ])("rejects missing/foreign Host-Origin pair %j %j", (host, origin) => {
    expect(codeOf(() => assertSameOrigin(host, origin))).toBe("REQUEST_ORIGIN_INVALID");
  });

  it("rejects declared oversize before touching the stream", async () => {
    let touched = false;
    const stream = {
      getReader() {
        touched = true;
        throw new Error("stream must not be touched");
      },
    } as unknown as ReadableStream<Uint8Array>;
    await expect(readBoundedBody(stream, "1048577")).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    expect(touched).toBe(false);
  });

  it("accepts exactly 1 MiB and rejects the detection byte", async () => {
    const exact = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1_048_576));
        controller.close();
      },
    });
    await expect(readBoundedBody(exact, null)).resolves.toHaveLength(1_048_576);

    const over = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1_048_576));
        controller.enqueue(new Uint8Array([1]));
        controller.close();
      },
    });
    await expect(readBoundedBody(over, "1")).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("accepts the exact declared limit without reading beyond the stream", async () => {
    const exact = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(1_048_576)); controller.close(); },
    });
    await expect(readBoundedBody(exact, "1048576")).resolves.toHaveLength(1_048_576);
  });

  it.each([null, "1", "dishonest", "-1"])("enforces the streaming cap for length %j", async (length) => {
    const over = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1_048_575));
        controller.enqueue(new Uint8Array([1, 2]));
        controller.close();
      },
    });
    await expect(readBoundedBody(over, length)).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });
});
