import { describe, expect, it } from "vitest";
import { FileFailure } from "@/lib/admission";
import { REQUIRED_HEADERS, parseCsvBytes } from "@/lib/csv";

const enc = new TextEncoder();
const header = REQUIRED_HEADERS.join(",");
const row = [
  "SYN-001", "Ada", "Synthetic", "ada@example.com", "+12025550100",
  "Example Labs", "Operator", "lead", "owner@example.org",
  "2026-01-02T03:04:05Z", "US",
].join(",");
const parse = (text: string) => parseCsvBytes(enc.encode(text));
const fail = (bytes: Uint8Array) => {
  try { parseCsvBytes(bytes); } catch (error) { return (error as FileFailure).code; }
  return undefined;
};

describe("byte and strict CSV semantics", () => {
  it("removes one BOM and parses one row", () => {
    const result = parse(`\uFEFF${header}\r\n${row}\r\n`);
    expect(result.sourceRows).toHaveLength(1);
    expect(result.sourceRows[0]?.sourceRecordNumber).toBe(1);
    expect(result.parsedLogicalRecords).toBe(1);
  });

  it("applies byte/file precedence", () => {
    expect(fail(new Uint8Array())).toBe("FILE_EMPTY");
    expect(fail(new Uint8Array([0xef, 0xbb, 0xbf]))).toBe("FILE_EMPTY");
    expect(fail(new Uint8Array([0, 0xff]))).toBe("FILE_NUL_BYTE");
    expect(fail(new Uint8Array([0xff]))).toBe("FILE_INVALID_UTF8");
  });

  it("removes at most one BOM and leaves a second BOM to header validation", () => {
    expect(fail(enc.encode(`\uFEFF\uFEFF${header}\n${row}`))).toBe("HEADER_MISSING");
  });

  it("gives NUL precedence over fatal UTF-8", () => {
    expect(fail(new Uint8Array([0xff, 0x00]))).toBe("FILE_NUL_BYTE");
  });

  it("distinguishes malformed quoting from a parsed ragged record", () => {
    expect(fail(enc.encode(`${header}\n"unterminated`))).toBe("FILE_MALFORMED_CSV");
    expect(fail(enc.encode(`${header}\n${row},extra`))).toBe("FILE_RAGGED_RECORD");
  });

  it("keeps quoted CR/LF and escaped quotes in one logical record", () => {
    const values = row.split(",");
    values[5] = `"Example, ""Quoted""\r\nLabs"`;
    const result = parse(`${header}\r\n${values.join(",")}\r\n`);
    expect(result.sourceRows[0]?.values[5]).toBe('Example, "Quoted"\r\nLabs');
    expect(result.sourceRows[0]?.sourceRecordNumber).toBe(1);
  });

  it.each([
    ["quoted comma", '"Example, Labs"', "Example, Labs"],
    ["doubled quote", '"Example ""Labs"""', 'Example "Labs"'],
    ["quoted LF", '"Example\nLabs"', "Example\nLabs"],
    ["quoted CR", '"Example\rLabs"', "Example\rLabs"],
  ])("parses %s", (_name, encoded, expected) => {
    const values = row.split(",");
    values[5] = encoded;
    expect(parse(`${header}\r\n${values.join(",")}\r\n`).sourceRows[0]?.values[5]).toBe(expected);
  });

  it("treats CRLF as one record boundary and a final ending as no extra record", () => {
    const result = parse(`${header}\r\n${row}\r\n`);
    expect(result.parsedLogicalRecords).toBe(1);
    expect(result.sourceRows).toHaveLength(1);
  });

  it.each([
    `${header}\n"unterminated`,
    `${header}\n"closed"junk,${row}`,
    `${header}\n${row.replace("Ada", '"A"da')}`,
  ])("rejects strict malformed quoting", (text) => {
    expect(fail(enc.encode(text))).toBe("FILE_MALFORMED_CSV");
  });

  it("ignores blank logical records while preserving record numbers", () => {
    const blank = ",          ,\t,\v,\f,\r, , , , ,";
    const result = parse(`${header}\n${blank}\n${row}\n`);
    expect(result.ignoredBlankRecords).toBe(1);
    expect(result.parsedLogicalRecords).toBe(2);
    expect(result.sourceRows[0]?.sourceRecordNumber).toBe(2);
  });

  it.each([
    ["HT", "\t"], ["LF", "\n"], ["VT", "\v"],
    ["FF", "\f"], ["CR", "\r"], ["SPACE", " "],
  ])("treats exact ASCII whitespace %s as blank within a parsed field", (_name, whitespace) => {
    const blank = Array(11).fill(`"${whitespace}"`).join(",");
    const result = parse(`${header}\n${blank}\n${row}`);
    expect(result.ignoredBlankRecords).toBe(1);
    expect(result.sourceRows[0]?.sourceRecordNumber).toBe(2);
  });
});

describe("header and row policies", () => {
  it("trims six-character ASCII whitespace and records ignored headers", () => {
    const headers = REQUIRED_HEADERS.map((h) => ` ${h}\t`).concat(" Extra ");
    const result = parse(`${headers.join(",")}\n${row},ignored\n`);
    expect(result.headers.slice(0, 11)).toEqual(REQUIRED_HEADERS);
    expect(result.ignoredSourceHeaders).toEqual(["Extra"]);
    expect(result.sourceRows[0]?.values.at(-1)).toBe("ignored");
  });

  it.each(["\t", "\n", "\v", "\f", "\r", " "])("trims header boundary %j", (whitespace) => {
    const headers: string[] = [...REQUIRED_HEADERS];
    headers[0] = `${whitespace}Contact ID${whitespace}`;
    const encodedHeaders = headers.map((value) => /[\r\n]/.test(value) ? `"${value}"` : value);
    expect(parse(`${encodedHeaders.join(",")}\n${row}`).headers[0]).toBe("Contact ID");
  });

  it("matches required headers case-sensitively", () => {
    const headers: string[] = [...REQUIRED_HEADERS];
    headers[0] = "contact ID";
    expect(fail(enc.encode(`${headers.join(",")}\n${row}`))).toBe("HEADER_MISSING");
  });

  it("preserves unexpected header source order and values as text data", () => {
    const headers = ["Zeta", ...REQUIRED_HEADERS, "Alpha"];
    const result = parse(`${headers.join(",")}\nzeta,${row},alpha`);
    expect(result.ignoredSourceHeaders).toEqual(["Zeta", "Alpha"]);
    expect(result.sourceRows[0]?.values).toEqual(["zeta", ...row.split(","), "alpha"]);
  });

  it("uses blank, duplicate, then missing header precedence", () => {
    expect(fail(enc.encode(`,${header}\n,${row}`))).toBe("HEADER_BLANK");
    const dup = [...REQUIRED_HEADERS]; dup[10] = "Contact ID";
    expect(fail(enc.encode(`${dup.join(",")}\n${row}`))).toBe("HEADER_DUPLICATE");
    const missing = REQUIRED_HEADERS.slice(0, -1);
    expect(fail(enc.encode(`${missing.join(",")}\n${row.split(",").slice(0, -1).join(",")}`))).toBe("HEADER_MISSING");
  });

  it("applies blank then duplicate then missing across colliding header defects", () => {
    const blankDuplicateMissing = ["", "Contact ID", "Contact ID", ...REQUIRED_HEADERS.slice(3, -1)];
    expect(fail(enc.encode(`${blankDuplicateMissing.join(",")}\n${Array(blankDuplicateMissing.length).fill("x").join(",")}`))).toBe("HEADER_BLANK");
    const duplicateMissing = ["Contact ID", "Contact ID", ...REQUIRED_HEADERS.slice(2, -1)];
    expect(fail(enc.encode(`${duplicateMissing.join(",")}\n${Array(duplicateMissing.length).fill("x").join(",")}`))).toBe("HEADER_DUPLICATE");
  });

  it("rejects header-only and blank-only data", () => {
    expect(fail(enc.encode(header))).toBe("FILE_NO_DATA_ROWS");
    expect(fail(enc.encode(`${header}\n,,,,,,,,,,\n`))).toBe("FILE_NO_DATA_ROWS");
  });

  it("accepts 1,000 and rejects 1,001 nonblank rows", () => {
    expect(parse(`${header}\n${Array(1000).fill(row).join("\n")}`).sourceRows).toHaveLength(1000);
    expect(fail(enc.encode(`${header}\n${Array(1001).fill(row).join("\n")}`))).toBe("FILE_TOO_MANY_ROWS");
  });
});
