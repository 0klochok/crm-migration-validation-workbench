import { createHash } from "node:crypto";
import { REQUIRED_HEADERS, parseCsvBytes } from "@/lib/csv";
import { MAPPING_PROFILE, TARGET_FIELDS } from "@/lib/mapping";
import { classifyParsedRows } from "@/lib/pipeline";

export const EXCEPTION_HEADERS = [
  "source_record_number", "source_contact_id", "source_first_name", "source_last_name",
  "source_email_address", "source_phone_number", "source_company", "source_job_title",
  "source_stage", "source_owner_email", "source_created_at", "source_country",
  "error_codes_json", "error_details_json", "duplicate_group_ids_json", "neutralized_fields_json",
] as const;

const SOURCE_EXCEPTION_FIELDS = EXCEPTION_HEADERS.slice(1, 12);

export function safeBase(filename: string): string {
  let value = filename.replace(/\.csv$/i, "").normalize("NFC");
  value = value.replace(/[^A-Za-z0-9._-]/g, "_").replace(/_+/g, "_");
  value = value.replace(/^[._-]+|[._-]+$/g, "").slice(0, 64).replace(/^[._-]+|[._-]+$/g, "");
  return value || "migration";
}

export function csvCell(value: string): string {
  return /[,"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

const csv = (rows: string[][]) => `${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`;

function neutralize(value: string): { value: string; neutralized: boolean } {
  const afterSpaces = value.replace(/^ +/, "");
  const unsafe = value.startsWith("\t") || value.startsWith("\r") || /^[=+\-@]/.test(afterSpaces);
  return { value: unsafe ? `'${value}` : value, neutralized: unsafe };
}

export function buildOutputPackage(
  inputBytes: Uint8Array,
  sourceFilename: string,
  clock: () => Date = () => new Date(),
) {
  const parsed = parseCsvBytes(inputBytes);
  const classified = classifyParsedRows(parsed);
  const base = safeBase(sourceFilename);
  const filenames = {
    northstarImportCsv: `${base}.northstar-import.csv`,
    exceptionsSafeCsv: `${base}.exceptions-safe.csv`,
    reconciliationJson: `${base}.reconciliation.json`,
  };

  const northstarImportCsv = csv([
    [...TARGET_FIELDS],
    ...classified.accepted.map((row) => TARGET_FIELDS.map((field) => row.target[field])),
  ]);

  const exceptionRows = classified.rejected.map((row) => {
    const displayed: string[] = [];
    const neutralizedFields: string[] = [];
    REQUIRED_HEADERS.forEach((sourceHeader, index) => {
      const result = neutralize(row.source[sourceHeader] ?? "");
      displayed.push(result.value);
      if (result.neutralized) neutralizedFields.push(SOURCE_EXCEPTION_FIELDS[index]!);
    });
    return [
      String(row.sourceRecordNumber),
      ...displayed,
      JSON.stringify(row.errors.map((error) => error.code)),
      JSON.stringify(row.errors.map((error) => error.message)),
      JSON.stringify(row.duplicateGroupIds),
      JSON.stringify(neutralizedFields),
    ];
  });
  const exceptionsSafeCsv = csv([[...EXCEPTION_HEADERS], ...exceptionRows]);

  const manifest = {
    manifest_schema_version: "1.0.0",
    mapping_profile_id: MAPPING_PROFILE.id,
    mapping_profile_version: MAPPING_PROFILE.version,
    source_schema_id: MAPPING_PROFILE.sourceSchemaId,
    target_schema_id: MAPPING_PROFILE.targetSchemaId,
    transformation_rule_version: MAPPING_PROFILE.transformationRuleVersion,
    source_filename_safe: `${base}.csv`,
    source_file_sha256: createHash("sha256").update(inputBytes).digest("hex"),
    parsed_logical_records: classified.parsedLogicalRecords,
    ignored_blank_records: classified.ignoredBlankRecords,
    ignored_source_headers: classified.ignoredSourceHeaders,
    source_rows: classified.sourceRows,
    accepted_rows: classified.acceptedRows,
    rejected_rows: classified.rejectedRows,
    duplicate_groups: classified.duplicateGroups,
    output_filenames: {
      northstar_import_csv: filenames.northstarImportCsv,
      exceptions_safe_csv: filenames.exceptionsSafeCsv,
      reconciliation_json: filenames.reconciliationJson,
    },
    generated_at: clock().toISOString(),
    row_outcomes: classified.rowOutcomes.map((row) => ({
      source_record_number: row.sourceRecordNumber,
      source_row_sha256: row.sourceRowSha256,
      status: row.status,
      target_output_row: row.targetOutputRow,
      exception_output_row: row.exceptionOutputRow,
      error_codes: row.errorCodes,
      duplicate_group_ids: row.duplicateGroupIds,
    })),
  };
  const reconciliationJson = `${JSON.stringify(manifest, null, 2)}\n`;
  return { filenames, northstarImportCsv, exceptionsSafeCsv, reconciliationJson, result: classified };
}
