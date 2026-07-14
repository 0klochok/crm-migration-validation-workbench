import { describe, expect, it } from "vitest";
import { EXCEPTION_HEADERS, buildOutputPackage, csvCell, safeBase } from "@/lib/serialize";
import { REQUIRED_HEADERS } from "@/lib/csv";

const header = REQUIRED_HEADERS.join(",");
const accepted = [
  "SYN-001", "Ada", "Synthetic", "ADA@EXAMPLE.COM", "+1 (202) 555-0100",
  "Example, Labs", "Operator", "new", "owner@example.org", "2026-01-02T03:04:05Z", "us",
].map(csvCell).join(",");
const rejected = [
  "=SYN-002", "", "Synthetic", "bad", "@unsafe", "+Formula Co", "-Role", "prospect",
  "owner@example.org", "2026-01-02T03:04:05Z", "FR",
].map(csvCell).join(",");
const bytes = new TextEncoder().encode(`${header}\r\n${accepted}\r\n${rejected}\r\n`);
const fixed = () => new Date("2026-07-11T12:34:56.789Z");

describe("deterministic serializers", () => {
  it("sanitizes adversarial names exactly", () => {
    expect(safeBase(" résumé final.csv")).toBe("r_sum_final");
    expect(safeBase("...___---.csv")).toBe("migration");
    expect(safeBase(`${"a".repeat(80)}.csv`)).toBe("a".repeat(64));
    expect(safeBase("a__b.csv")).toBe("a_b");
  });

  it.each([
    ["plain.csv", "plain"], ["e\u0301.csv", "migration"], ["a b.csv", "a_b"],
    ["a___b.csv", "a_b"], ["._-abc-_.csv", "abc"],
    [`${"a".repeat(63)}-é.csv`, "a".repeat(63)], ["---.csv", "migration"],
  ])("applies every safe-base stage to %s", (filename, expected) => {
    const result = safeBase(filename);
    expect(result).toBe(expected);
    expect(result).toMatch(/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/);
    expect(result.length).toBeLessThanOrEqual(64);
  });

  it("uses minimal CSV quoting", () => {
    expect(csvCell("")).toBe("");
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell("a\rb")).toBe('"a\rb"');
  });

  it("emits no BOM, LF-only records, exactly one final LF, and unquoted empty cells", () => {
    const optionalEmpty = [
      "SYN-EMPTY", "Ada", "Synthetic", "ada@example.com", "", "", "", "lead",
      "owner@example.org", "2026-01-02T03:04:05Z", "US",
    ].map(csvCell).join(",");
    const output = buildOutputPackage(new TextEncoder().encode(`${header}\n${optionalEmpty}\n`), "empty.csv", fixed);
    expect(output.northstarImportCsv.charCodeAt(0)).not.toBe(0xfeff);
    expect(output.northstarImportCsv).not.toContain("\r");
    expect(output.northstarImportCsv.endsWith("\n")).toBe(true);
    expect(output.northstarImportCsv.endsWith("\n\n")).toBe(false);
    expect(output.northstarImportCsv.split("\n")[1]).toContain("ada@example.com,,,,lead");
  });

  it("emits value-preserving import and neutralized fixed-header exceptions", () => {
    const output = buildOutputPackage(bytes, "../Résumé CRM.csv", fixed);
    expect(output.filenames).toEqual({
      northstarImportCsv: "R_sum_CRM.northstar-import.csv",
      exceptionsSafeCsv: "R_sum_CRM.exceptions-safe.csv",
      reconciliationJson: "R_sum_CRM.reconciliation.json",
    });
    expect(output.northstarImportCsv).toBe(
      "external_id,first_name,last_name,email,phone,company_name,job_title,lifecycle_stage,owner_email,created_at,country_code\n" +
      'SYN-001,Ada,Synthetic,ada@example.com,+12025550100,"Example, Labs",Operator,lead,owner@example.org,2026-01-02T03:04:05.000Z,US\n',
    );
    const exceptionLines = output.exceptionsSafeCsv.split("\n");
    expect(exceptionLines[0]).toBe(EXCEPTION_HEADERS.join(","));
    expect(exceptionLines[1]).toContain("'=SYN-002");
    expect(exceptionLines[1]).toContain("'@unsafe");
    expect(exceptionLines[1]).toContain("'+Formula Co");
    expect(exceptionLines[1]).toContain("'-Role");
    expect(exceptionLines[1]).toContain('"[""source_contact_id"",""source_phone_number"",""source_company"",""source_job_title""]"');
    expect(output.exceptionsSafeCsv.endsWith("\n")).toBe(true);
  });

  it("neutralizes every trigger after leading spaces and reports identifiers in fixed order", () => {
    const sourceValues = [
      " =SYN", "", " -Synthetic", " @bad", "+12025550100", "\tExample Labs",
      "\rOperator", "lead", "owner@example.org", "2026-01-02T03:04:05Z", "US",
    ];
    const source = sourceValues.map(csvCell).join(",");
    const output = buildOutputPackage(new TextEncoder().encode(`${header}\n${source}\n`), "triggers.csv", fixed);
    const line = output.exceptionsSafeCsv.split("\n")[1]!;
    expect(line).toContain("' =SYN");
    expect(line).toContain("' -Synthetic");
    expect(line).toContain("' @bad");
    expect(line).toContain("'+12025550100");
    expect(line).toContain("'\tExample Labs");
    expect(line).toContain("'\rOperator");
    expect(line).toContain('"[""source_contact_id"",""source_last_name"",""source_email_address"",""source_phone_number"",""source_company"",""source_job_title""]"');
  });

  it("includes ignored values in row hashes while omitting ignored headers from both CSV schemas", () => {
    const withIgnored = (value: string) => new TextEncoder().encode(`${header},Ignored Header\n${accepted},${value}\n`);
    const first = buildOutputPackage(withIgnored("alpha"), "ignored.csv", fixed);
    const second = buildOutputPackage(withIgnored("beta"), "ignored.csv", fixed);
    const firstManifest = JSON.parse(first.reconciliationJson);
    const secondManifest = JSON.parse(second.reconciliationJson);
    expect(firstManifest.ignored_source_headers).toEqual(["Ignored Header"]);
    expect(firstManifest.row_outcomes[0].source_row_sha256).not.toBe(secondManifest.row_outcomes[0].source_row_sha256);
    expect(first.northstarImportCsv.split("\n")[0]).not.toContain("Ignored Header");
    expect(first.exceptionsSafeCsv.split("\n")[0]).not.toContain("Ignored Header");
  });

  it("emits pretty native JSON with exact key order, constants, outcomes, and final LF", () => {
    const output = buildOutputPackage(bytes, "Synthetic.csv", fixed);
    const manifest = JSON.parse(output.reconciliationJson);
    expect(Object.keys(manifest)).toEqual([
      "manifest_schema_version", "mapping_profile_id", "mapping_profile_version", "source_schema_id",
      "target_schema_id", "transformation_rule_version", "source_filename_safe", "source_file_sha256",
      "parsed_logical_records", "ignored_blank_records", "ignored_source_headers", "source_rows",
      "accepted_rows", "rejected_rows", "duplicate_groups", "output_filenames", "generated_at", "row_outcomes",
    ]);
    expect(manifest).toMatchObject({
      manifest_schema_version: "1.0.0", source_filename_safe: "Synthetic.csv",
      source_rows: 2, accepted_rows: 1, rejected_rows: 1, duplicate_groups: 0,
      generated_at: "2026-07-11T12:34:56.789Z",
    });
    expect(Object.keys(manifest.row_outcomes[0])).toEqual([
      "source_record_number", "source_row_sha256", "status", "target_output_row",
      "exception_output_row", "error_codes", "duplicate_group_ids",
    ]);
    expect(output.reconciliationJson.endsWith("\n")).toBe(true);
    expect(output.reconciliationJson).not.toContain("\\/");
  });

  it("matches the complete fixed-clock two-row byte and hash oracle", () => {
    const goldenSource =
      "Contact ID,First Name,Last Name,Email Address,Phone Number,Company,Job Title,Stage,Owner Email,Created At,Country,Ignored Formula\r\n" +
      'SYN-001,Ada,Synthetic,ADA@EXAMPLE.COM,+1 (202) 555-0100,"Example, Labs",Operator,new,owner@example.org,2026-01-02T03:04:05Z,us,ignored\r\n' +
      "=SYN-002,,Synthetic,bad,@unsafe,+Formula Co,-Role,prospect,owner@example.org,2026-01-02T03:04:05Z,FR,=ignored\r\n";
    const output = buildOutputPackage(new TextEncoder().encode(goldenSource), "golden.csv", fixed);

    expect(output.filenames).toEqual({
      northstarImportCsv: "golden.northstar-import.csv",
      exceptionsSafeCsv: "golden.exceptions-safe.csv",
      reconciliationJson: "golden.reconciliation.json",
    });
    expect(output.northstarImportCsv).toBe(
      "external_id,first_name,last_name,email,phone,company_name,job_title,lifecycle_stage,owner_email,created_at,country_code\n" +
      'SYN-001,Ada,Synthetic,ada@example.com,+12025550100,"Example, Labs",Operator,lead,owner@example.org,2026-01-02T03:04:05.000Z,US\n',
    );
    expect(output.exceptionsSafeCsv).toBe(
      "source_record_number,source_contact_id,source_first_name,source_last_name,source_email_address,source_phone_number,source_company,source_job_title,source_stage,source_owner_email,source_created_at,source_country,error_codes_json,error_details_json,duplicate_group_ids_json,neutralized_fields_json\n" +
      "2,'=SYN-002,,Synthetic,bad,'@unsafe,'+Formula Co,'-Role,prospect,owner@example.org,2026-01-02T03:04:05Z,FR,\"[\"\"REQUIRED_FIRST_NAME\"\",\"\"FORMAT_EXTERNAL_ID\"\",\"\"FORMAT_EMAIL\"\",\"\"FORMAT_PHONE\"\",\"\"ENUM_LIFECYCLE_STAGE\"\",\"\"FORMAT_COUNTRY_CODE\"\"]\",\"[\"\"Required value is missing.\"\",\"\"Value violates the declared format constraint.\"\",\"\"Value violates the declared format constraint.\"\",\"\"Value violates the declared format constraint.\"\",\"\"Value is not in the declared lifecycle-stage enum.\"\",\"\"Value violates the declared format constraint.\"\"]\",[],\"[\"\"source_contact_id\"\",\"\"source_phone_number\"\",\"\"source_company\"\",\"\"source_job_title\"\"]\"\n",
    );
    expect(output.reconciliationJson).toBe(`{
  "manifest_schema_version": "1.0.0",
  "mapping_profile_id": "legacy-contacts-to-northstar-v1",
  "mapping_profile_version": "1.0.0",
  "source_schema_id": "legacy-contacts-v1",
  "target_schema_id": "northstar-contacts-import-v1",
  "transformation_rule_version": "1.0.0",
  "source_filename_safe": "golden.csv",
  "source_file_sha256": "8db882afbb282c826195b4188c83e6943fd33f8e3773c8528ba1e6b7d2255dc3",
  "parsed_logical_records": 2,
  "ignored_blank_records": 0,
  "ignored_source_headers": [
    "Ignored Formula"
  ],
  "source_rows": 2,
  "accepted_rows": 1,
  "rejected_rows": 1,
  "duplicate_groups": 0,
  "output_filenames": {
    "northstar_import_csv": "golden.northstar-import.csv",
    "exceptions_safe_csv": "golden.exceptions-safe.csv",
    "reconciliation_json": "golden.reconciliation.json"
  },
  "generated_at": "2026-07-11T12:34:56.789Z",
  "row_outcomes": [
    {
      "source_record_number": 1,
      "source_row_sha256": "df11fbffa75671ecc04e471bb85dd85d9b9d890dba670291ba25687d894f7b81",
      "status": "accepted",
      "target_output_row": 1,
      "exception_output_row": null,
      "error_codes": [],
      "duplicate_group_ids": []
    },
    {
      "source_record_number": 2,
      "source_row_sha256": "7f94a6ba5edbfc8babbe39847979e7e4ef58ed90345ed744f4bc30e22ed72647",
      "status": "rejected",
      "target_output_row": null,
      "exception_output_row": 1,
      "error_codes": [
        "REQUIRED_FIRST_NAME",
        "FORMAT_EXTERNAL_ID",
        "FORMAT_EMAIL",
        "FORMAT_PHONE",
        "ENUM_LIFECYCLE_STAGE",
        "FORMAT_COUNTRY_CODE"
      ],
      "duplicate_group_ids": []
    }
  ]
}
`);
  });
});
