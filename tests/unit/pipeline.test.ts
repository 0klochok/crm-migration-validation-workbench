import { describe, expect, it } from "vitest";
import { parseCsvBytes, REQUIRED_HEADERS } from "@/lib/csv";
import { classifyParsedRows } from "@/lib/pipeline";

const header = [...REQUIRED_HEADERS, "Ignored"].join(",");
const make = (id: string, email: string, extra: string, first = "Synthetic") => [
  id, first, "Contact", email, "+12025550100", "Example Labs", "Operator", "lead",
  "owner@example.org", "2026-01-02T03:04:05Z", "US", extra,
].join(",");

describe("connected duplicates and reconciliation", () => {
  it("forms transitive components, assigns stable IDs, rejects every group row, and excludes invalid keys", () => {
    const csv = [
      header,
      make("SYN-A", "x@example.com", "one"),
      make("SYN-A", "y@example.com", "two"),
      make("SYN-B", "Y@EXAMPLE.COM", "three"),
      make("syn-a", "z@example.com", "four"),
      make("bad id", "q@example.com", "five"),
      make("bad id", "r@example.com", "six"),
    ].join("\n");
    const result = classifyParsedRows(parseCsvBytes(new TextEncoder().encode(csv)));
    expect(result.duplicateGroups).toBe(1);
    expect(result.accepted.map((row) => row.sourceRecordNumber)).toEqual([4]);
    expect(result.rejected.map((row) => row.sourceRecordNumber)).toEqual([1, 2, 3, 5, 6]);
    expect(result.rejected.slice(0, 3).map((row) => row.duplicateGroupIds)).toEqual([["DG-001"], ["DG-001"], ["DG-001"]]);
    expect(result.rejected[0]?.errors.map((error) => error.code)).toEqual(["DUPLICATE_EXTERNAL_ID"]);
    expect(result.rejected[1]?.errors.map((error) => error.code)).toEqual(["DUPLICATE_EXTERNAL_ID", "DUPLICATE_EMAIL"]);
    expect(result.rejected[2]?.errors.map((error) => error.code)).toEqual(["DUPLICATE_EMAIL"]);
    expect(result.rejected.slice(3).map((row) => row.errors.map((error) => error.code))).toEqual([["FORMAT_EXTERNAL_ID"], ["FORMAT_EXTERNAL_ID"]]);
  });

  it("produces one outcome and exactly one partition mapping per source row", () => {
    const csv = [header, make("SYN-1", "one@example.com", "one"), make("SYN-2", "two@example.com", "two", "")].join("\n");
    const result = classifyParsedRows(parseCsvBytes(new TextEncoder().encode(csv)));
    expect(result.sourceRows).toBe(2);
    expect(result.acceptedRows + result.rejectedRows).toBe(2);
    expect(result.rowOutcomes).toHaveLength(2);
    expect(result.rowOutcomes[0]).toMatchObject({ status: "accepted", targetOutputRow: 1, exceptionOutputRow: null });
    expect(result.rowOutcomes[1]).toMatchObject({ status: "rejected", targetOutputRow: null, exceptionOutputRow: 1 });
    expect(new Set(result.rowOutcomes.map((row) => row.sourceRowSha256)).size).toBe(2);
    expect(result.parsedLogicalRecords).toBe(result.ignoredBlankRecords + result.sourceRows);
    expect(result.rowOutcomes.filter((row) => row.status === "accepted").map((row) => row.targetOutputRow)).toEqual([1]);
    expect(result.rowOutcomes.filter((row) => row.status === "accepted").every((row) => row.exceptionOutputRow === null)).toBe(true);
    expect(result.rowOutcomes.filter((row) => row.status === "rejected").map((row) => row.exceptionOutputRow)).toEqual([1]);
    expect(result.rowOutcomes.filter((row) => row.status === "rejected").every((row) => row.targetOutputRow === null)).toBe(true);
  });

  it("fails generically when parsed logical-record accounting is inconsistent", () => {
    const parsed = parseCsvBytes(new TextEncoder().encode([header, make("SYN-1", "one@example.com", "one")].join("\n")));
    parsed.parsedLogicalRecords += 1;
    expect(() => classifyParsedRows(parsed)).toThrowError("reconciliation invariant failed");
  });

  it("includes ignored-header values in source row hashes", () => {
    const parsed = parseCsvBytes(new TextEncoder().encode([header, make("SYN-1", "one@example.com", "alpha"), make("SYN-2", "two@example.com", "beta")].join("\n")));
    parsed.sourceRows[1]!.values[0] = "SYN-1";
    parsed.sourceRows[1]!.values[3] = "one@example.com";
    const result = classifyParsedRows(parsed);
    expect(result.rowOutcomes[0]?.sourceRowSha256).not.toBe(result.rowOutcomes[1]?.sourceRowSha256);
  });
});
