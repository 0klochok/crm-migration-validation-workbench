import { createHash } from "node:crypto";
import type { ParsedCsv } from "@/lib/csv";
import { normalizeMappedRow, type RowError, type TargetRow } from "@/lib/normalize";

export interface ClassifiedRow {
  sourceRecordNumber: number;
  sourceRowSha256: string;
  rawValues: string[];
  source: Record<string, string>;
  target: TargetRow;
  errors: RowError[];
  duplicateGroupIds: string[];
}

export interface RowOutcome {
  sourceRecordNumber: number;
  sourceRowSha256: string;
  status: "accepted" | "rejected";
  targetOutputRow: number | null;
  exceptionOutputRow: number | null;
  errorCodes: string[];
  duplicateGroupIds: string[];
}

const duplicateMessage = "Valid key is duplicated in the declared duplicate group.";

export function classifyParsedRows(parsed: ParsedCsv) {
  const rows = parsed.sourceRows.map((row) => {
    const source = Object.fromEntries(parsed.headers.map((header, index) => [header, row.values[index] ?? ""]));
    const normalized = normalizeMappedRow(source);
    return {
      sourceRecordNumber: row.sourceRecordNumber,
      sourceRowSha256: createHash("sha256").update(JSON.stringify(row.values), "utf8").digest("hex"),
      rawValues: row.values,
      source,
      target: normalized.target,
      errors: [...normalized.errors],
      duplicateGroupIds: [] as string[],
      validExternalId: normalized.validExternalId,
      validEmail: normalized.validEmail,
    };
  });

  const parent = rows.map((_, index) => index);
  const find = (value: number): number => parent[value] === value ? value : (parent[value] = find(parent[value]!));
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  const idMap = new Map<string, number[]>();
  const emailMap = new Map<string, number[]>();
  rows.forEach((row, index) => {
    if (row.validExternalId) idMap.set(row.target.external_id, [...(idMap.get(row.target.external_id) ?? []), index]);
    if (row.validEmail) emailMap.set(row.target.email, [...(emailMap.get(row.target.email) ?? []), index]);
  });
  const duplicateIds = new Set<number>();
  const duplicateEmails = new Set<number>();
  for (const indices of idMap.values()) if (indices.length > 1) {
    indices.forEach((index) => duplicateIds.add(index));
    indices.slice(1).forEach((index) => union(indices[0]!, index));
  }
  for (const indices of emailMap.values()) if (indices.length > 1) {
    indices.forEach((index) => duplicateEmails.add(index));
    indices.slice(1).forEach((index) => union(indices[0]!, index));
  }

  const components = new Map<number, number[]>();
  rows.forEach((_, index) => {
    const root = find(index);
    components.set(root, [...(components.get(root) ?? []), index]);
  });
  const groups = [...components.values()]
    .filter((indices) => indices.length > 1)
    .sort((a, b) => rows[a[0]!]!.sourceRecordNumber - rows[b[0]!]!.sourceRecordNumber);
  groups.forEach((indices, groupIndex) => {
    const id = `DG-${String(groupIndex + 1).padStart(3, "0")}`;
    indices.forEach((index) => rows[index]!.duplicateGroupIds.push(id));
  });
  rows.forEach((row, index) => {
    if (duplicateIds.has(index)) row.errors.push({ code: "DUPLICATE_EXTERNAL_ID", field: "external_id", message: duplicateMessage });
    if (duplicateEmails.has(index)) row.errors.push({ code: "DUPLICATE_EMAIL", field: "email", message: duplicateMessage });
  });

  const accepted: ClassifiedRow[] = [];
  const rejected: ClassifiedRow[] = [];
  rows.forEach((row) => {
    const clean: ClassifiedRow = row;
    (row.errors.length === 0 ? accepted : rejected).push(clean);
  });
  const acceptedIndex = new Map(accepted.map((row, index) => [row.sourceRecordNumber, index + 1]));
  const rejectedIndex = new Map(rejected.map((row, index) => [row.sourceRecordNumber, index + 1]));
  const rowOutcomes: RowOutcome[] = rows.map((row) => ({
    sourceRecordNumber: row.sourceRecordNumber,
    sourceRowSha256: row.sourceRowSha256,
    status: row.errors.length === 0 ? "accepted" : "rejected",
    targetOutputRow: acceptedIndex.get(row.sourceRecordNumber) ?? null,
    exceptionOutputRow: rejectedIndex.get(row.sourceRecordNumber) ?? null,
    errorCodes: row.errors.map((error) => error.code),
    duplicateGroupIds: [...row.duplicateGroupIds],
  }));
  const acceptedOutcomes = rowOutcomes.filter((row) => row.status === "accepted");
  const rejectedOutcomes = rowOutcomes.filter((row) => row.status === "rejected");
  const acceptedMappingsAreExact = acceptedOutcomes.length === accepted.length && acceptedOutcomes.every(
    (row, index) => row.targetOutputRow === index + 1 && row.exceptionOutputRow === null,
  );
  const rejectedMappingsAreExact = rejectedOutcomes.length === rejected.length && rejectedOutcomes.every(
    (row, index) => row.exceptionOutputRow === index + 1 && row.targetOutputRow === null,
  );
  if (
    parsed.parsedLogicalRecords !== parsed.ignoredBlankRecords + rows.length ||
    rows.length !== accepted.length + rejected.length ||
    rowOutcomes.length !== rows.length ||
    !acceptedMappingsAreExact ||
    !rejectedMappingsAreExact
  ) {
    throw new Error("reconciliation invariant failed");
  }
  return {
    headers: parsed.headers,
    ignoredSourceHeaders: parsed.ignoredSourceHeaders,
    parsedLogicalRecords: parsed.parsedLogicalRecords,
    ignoredBlankRecords: parsed.ignoredBlankRecords,
    sourceRows: rows.length,
    acceptedRows: accepted.length,
    rejectedRows: rejected.length,
    duplicateGroups: groups.length,
    accepted,
    rejected,
    rowOutcomes,
  };
}
