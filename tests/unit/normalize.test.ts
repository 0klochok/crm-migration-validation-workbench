import { describe, expect, it } from "vitest";
import { MAPPING_PROFILE } from "@/lib/mapping";
import { normalizeMappedRow } from "@/lib/normalize";

const valid = {
  "Contact ID": " 000_SYN-1 ",
  "First Name": " Jose\u0301 ",
  "Last Name": " Synthetic ",
  "Email Address": " ADA+TAG@EXAMPLE.COM ",
  "Phone Number": " +1 (202) 555-0100 ",
  Company: " Example  Labs ",
  "Job Title": " Operator ",
  Stage: " MQL ",
  "Owner Email": " OWNER@EXAMPLE.ORG ",
  "Created At": "2026-01-02T03:04:05.6+02:30",
  Country: " united states ",
};

const errorCodes = (source: Record<string, string>) => normalizeMappedRow(source).errors.map((error) => error.code);
const errorFor = (sourceField: string, value: string) =>
  normalizeMappedRow({ ...valid, [sourceField]: value }).errors[0];

describe("fixed profile", () => {
  it("is immutable, versioned, complete, and transparent", () => {
    expect(MAPPING_PROFILE.id).toBe("legacy-contacts-to-northstar-v1");
    expect(MAPPING_PROFILE.version).toBe("1.0.0");
    expect(MAPPING_PROFILE.sourceSchemaId).toBe("legacy-contacts-v1");
    expect(MAPPING_PROFILE.targetSchemaId).toBe("northstar-contacts-import-v1");
    expect(Object.keys(MAPPING_PROFILE.fields)).toHaveLength(11);
    expect(Object.isFrozen(MAPPING_PROFILE)).toBe(true);
  });

  it("declares the exact required and optional target catalogs", () => {
    expect(MAPPING_PROFILE.requiredTargets).toEqual([
      "external_id", "first_name", "last_name", "email", "lifecycle_stage",
      "owner_email", "created_at", "country_code",
    ]);
    expect(MAPPING_PROFILE.optionalTargets).toEqual(["phone", "company_name", "job_title"]);
  });
});

describe("deterministic field pipeline", () => {
  it("normalizes every valid field exactly", () => {
    const result = normalizeMappedRow(valid);
    expect(result.errors).toEqual([]);
    expect(result.target).toEqual({
      external_id: "000_SYN-1",
      first_name: "José",
      last_name: "Synthetic",
      email: "ada+tag@example.com",
      phone: "+12025550100",
      company_name: "Example  Labs",
      job_title: "Operator",
      lifecycle_stage: "qualified",
      owner_email: "owner@example.org",
      created_at: "2026-01-02T00:34:05.600Z",
      country_code: "US",
    });
    expect(result.validExternalId).toBe(true);
    expect(result.validEmail).toBe(true);
  });

  it.each([
    ["ua", "UA"], ["ukraine", "UA"], ["sk", "SK"], ["slovakia", "SK"],
    ["us", "US"], ["usa", "US"], ["united states", "US"],
    ["gb", "GB"], ["uk", "GB"], ["united kingdom", "GB"],
    ["de", "DE"], ["germany", "DE"], ["pl", "PL"], ["poland", "PL"],
  ])("maps country alias %s to %s", (input, expected) => {
    const result = normalizeMappedRow({ ...valid, Country: input });
    expect(result.errors).toEqual([]);
    expect(result.target.country_code).toBe(expected);
  });

  it.each([
    ["lead", "lead"], ["new", "lead"], ["qualified", "qualified"],
    ["mql", "qualified"], ["customer", "customer"], ["client", "customer"],
  ])("maps lifecycle alias %s to %s", (input, expected) => {
    const result = normalizeMappedRow({ ...valid, Stage: input });
    expect(result.errors).toEqual([]);
    expect(result.target.lifecycle_stage).toBe(expected);
  });

  it.each([
    ["Contact ID", "REQUIRED_EXTERNAL_ID"], ["First Name", "REQUIRED_FIRST_NAME"],
    ["Last Name", "REQUIRED_LAST_NAME"], ["Email Address", "REQUIRED_EMAIL"],
    ["Stage", "REQUIRED_LIFECYCLE_STAGE"], ["Owner Email", "REQUIRED_OWNER_EMAIL"],
    ["Created At", "REQUIRED_CREATED_AT"], ["Country", "REQUIRED_COUNTRY_CODE"],
  ])("emits exact required error for %s", (field, code) => {
    expect(errorCodes({ ...valid, [field]: "" })).toEqual([code]);
    expect(errorFor(field, "")?.message).toBe("Required value is missing.");
  });

  it.each(["Phone Number", "Company", "Job Title"])("accepts empty optional %s", (field) => {
    expect(errorCodes({ ...valid, [field]: "" })).toEqual([]);
  });

  it.each([
    ["Contact ID", "external_id"], ["First Name", "first_name"], ["Last Name", "last_name"],
    ["Email Address", "email"], ["Phone Number", "phone"], ["Company", "company_name"],
    ["Job Title", "job_title"], ["Stage", "lifecycle_stage"], ["Owner Email", "owner_email"],
    ["Created At", "created_at"], ["Country", "country_code"],
  ])("reports C0 control identity and precedence for %s", (sourceField, targetField) => {
    const result = normalizeMappedRow({ ...valid, [sourceField]: `x\u0001${"y".repeat(300)}` });
    expect(result.errors[0]).toEqual({
      code: "FORMAT_CONTROL_CHARACTER", field: targetField,
      message: "Value contains a prohibited C0 control character.",
    });
  });

  it("handles 0/1/2/3 fractions and rejects leap seconds, lowercase, overflow and 4 digits", () => {
    const expected = [
      ["2026-01-02T03:04:05Z", "2026-01-02T03:04:05.000Z"],
      ["2026-01-02T03:04:05.1Z", "2026-01-02T03:04:05.100Z"],
      ["2026-01-02T03:04:05.12Z", "2026-01-02T03:04:05.120Z"],
      ["2026-01-02T03:04:05.123Z", "2026-01-02T03:04:05.123Z"],
    ];
    for (const [input, output] of expected) {
      expect(normalizeMappedRow({ ...valid, "Created At": input }).target.created_at).toBe(output);
    }
    for (const input of [
      "2026-01-02T03:04:60Z", "2026-01-02t03:04:05z", "2026-01-02T03:04:05.1234Z",
      "0001-01-01T00:00:00+14:00", "9999-12-31T23:59:59-14:00", "2026-02-30T00:00:00Z",
    ]) expect(normalizeMappedRow({ ...valid, "Created At": input }).errors.map((e) => e.code)).toContain("FORMAT_CREATED_AT");
  });

  it("uses Unicode code points for length before ASCII format", () => {
    expect(normalizeMappedRow({ ...valid, "First Name": "😀".repeat(100) }).errors).toEqual([]);
    expect(normalizeMappedRow({ ...valid, "First Name": "😀".repeat(101) }).errors[0]?.code).toBe("LENGTH_FIRST_NAME");
    expect(normalizeMappedRow({ ...valid, "Contact ID": "é".repeat(65) }).errors[0]?.code).toBe("LENGTH_EXTERNAL_ID");
    expect(normalizeMappedRow({ ...valid, "Contact ID": "é" }).errors[0]?.code).toBe("FORMAT_EXTERNAL_ID");
  });

  it("enforces every non-email text maximum and maximum-plus-one", () => {
    for (const [field, maximum, code] of [
      ["Contact ID", 64, "LENGTH_EXTERNAL_ID"], ["First Name", 100, "LENGTH_FIRST_NAME"],
      ["Last Name", 100, "LENGTH_LAST_NAME"], ["Company", 200, "LENGTH_COMPANY_NAME"],
      ["Job Title", 150, "LENGTH_JOB_TITLE"],
    ] as const) {
      expect(errorCodes({ ...valid, [field]: "A".repeat(maximum) })).toEqual([]);
      expect(errorCodes({ ...valid, [field]: "A".repeat(maximum + 1) })).toEqual([code]);
    }
  });

  it("enforces email/owner total, local, domain, and label boundaries", () => {
    const domain252 = [63, 63, 63, 60].map((size) => "a".repeat(size)).join(".");
    const total254 = `a@${domain252}`;
    expect(total254).toHaveLength(254);
    for (const field of ["Email Address", "Owner Email"]) {
      expect(errorCodes({ ...valid, [field]: total254 })).toEqual([]);
      expect(errorCodes({ ...valid, [field]: `aa@${domain252}` })).toEqual([
        field === "Email Address" ? "LENGTH_EMAIL" : "LENGTH_OWNER_EMAIL",
      ]);
      expect(errorCodes({ ...valid, [field]: `${"a".repeat(64)}@example.com` })).toEqual([]);
      expect(errorCodes({ ...valid, [field]: `${"a".repeat(65)}@example.com` })).toEqual([
        field === "Email Address" ? "LENGTH_EMAIL" : "LENGTH_OWNER_EMAIL",
      ]);
      expect(errorCodes({ ...valid, [field]: `a@${"b".repeat(63)}.com` })).toEqual([]);
      expect(errorCodes({ ...valid, [field]: `a@${"b".repeat(64)}.com` })).toEqual([
        field === "Email Address" ? "FORMAT_EMAIL" : "FORMAT_OWNER_EMAIL",
      ]);
    }
    const domain253 = [63, 63, 63, 61].map((size) => "a".repeat(size)).join(".");
    expect(domain253).toHaveLength(253);
    expect(errorCodes({ ...valid, "Email Address": `a@${domain253}` })).toEqual(["LENGTH_EMAIL"]);
  });

  it("enforces email grammar and local-part length", () => {
    for (const email of [".a@example.com", "a..b@example.com", "a@localhost", "a@-bad.example", "a@@example.com"]) {
      expect(normalizeMappedRow({ ...valid, "Email Address": email }).errors.map((e) => e.code)).toContain("FORMAT_EMAIL");
    }
    expect(normalizeMappedRow({ ...valid, "Email Address": `${"a".repeat(65)}@example.com` }).errors.map((e) => e.code)).toContain("LENGTH_EMAIL");
  });

  it.each([
    ["a@example.com", []], ["A!#$%&'*+/=?^_`{|}~-@example.com", []],
    ["aexample.com", ["FORMAT_EMAIL"]], ["a@@example.com", ["FORMAT_EMAIL"]],
    [".a@example.com", ["FORMAT_EMAIL"]], ["a.@example.com", ["FORMAT_EMAIL"]],
    ["a..b@example.com", ["FORMAT_EMAIL"]], ["é@example.com", ["FORMAT_EMAIL"]],
    ["a@example", ["FORMAT_EMAIL"]], ["a@-example.com", ["FORMAT_EMAIL"]],
    ["a@example-.com", ["FORMAT_EMAIL"]],
  ])("applies exact email grammar to %s", (email, expected) => {
    expect(errorCodes({ ...valid, "Email Address": email })).toEqual(expected);
  });

  it("lowercases both email fields without altering external-ID case or leading zeros", () => {
    const result = normalizeMappedRow({
      ...valid, "Contact ID": "00AbC", "Email Address": "ADA@EXAMPLE.COM",
      "Owner Email": "OWNER@EXAMPLE.ORG",
    });
    expect(result.target.external_id).toBe("00AbC");
    expect(result.target.email).toBe("ada@example.com");
    expect(result.target.owner_email).toBe("owner@example.org");
  });

  it.each([
    ["2000-02-29T23:59:59Z", "2000-02-29T23:59:59.000Z"],
    ["2026-01-02T00:00:00+14:00", "2026-01-01T10:00:00.000Z"],
    ["2026-01-02T03:04:05+02:30", "2026-01-02T00:34:05.000Z"],
    ["2026-01-02T03:04:05-02:30", "2026-01-02T05:34:05.000Z"],
  ])("canonicalizes timestamp %s", (input, expected) => {
    const result = normalizeMappedRow({ ...valid, "Created At": input });
    expect(result.errors).toEqual([]);
    expect(result.target.created_at).toBe(expected);
  });

  it.each([
    "1900-02-29T00:00:00Z", "2026-00-01T00:00:00Z", "2026-13-01T00:00:00Z",
    "2026-04-31T00:00:00Z", "2026-01-00T00:00:00Z", "2026-01-01T24:00:00Z",
    "2026-01-01T23:60:00Z", "2026-01-01T23:59:60Z", "2026-01-01T00:00:00+14:01",
    "2026-01-01T00:00:00+15:00", "2026-01-01T00:00:00", "2026-01-01t00:00:00z",
    "0001-01-01T00:00:00+00:01", "9999-12-31T23:59:59-00:01",
  ])("rejects timestamp boundary %s", (input) => {
    expect(errorCodes({ ...valid, "Created At": input })).toEqual(["FORMAT_CREATED_AT"]);
  });

  it("keeps phone length and format outcomes disjoint", () => {
    expect(normalizeMappedRow({ ...valid, "Phone Number": "+1234567" }).errors.map((e) => e.code)).toEqual(["LENGTH_PHONE"]);
    expect(normalizeMappedRow({ ...valid, "Phone Number": "12025550100" }).errors.map((e) => e.code)).toEqual(["FORMAT_PHONE"]);
    expect(normalizeMappedRow({ ...valid, "Phone Number": "+12/345678" }).errors.map((e) => e.code)).toEqual(["FORMAT_PHONE"]);
  });

  it.each([
    ["+12025550", []],
    ["+120255501000000", []],
    ["+1202555", ["LENGTH_PHONE"]],
    ["+1202555010000000", ["LENGTH_PHONE"]],
  ])("uses the authorized inline generic phone boundary %s", (phone, expected) => {
    expect(errorCodes({ ...valid, "Phone Number": phone })).toEqual(expected);
  });

  it("removes only declared phone separators and preserves exactly one leading plus", () => {
    expect(normalizeMappedRow({ ...valid, "Phone Number": "+1 (202).555-0100" }).target.phone).toBe("+12025550100");
    for (const phone of ["12025550100", "++12025550100", "+02025550100", "+1/202/555/0100"])
      expect(errorCodes({ ...valid, "Phone Number": phone })).toEqual(["FORMAT_PHONE"]);
  });

  it("does not infer a phone country code and accepts an empty phone", () => {
    expect(errorCodes({ ...valid, "Phone Number": "2025550100" })).toEqual(["FORMAT_PHONE"]);
    expect(errorCodes({ ...valid, "Phone Number": "" })).toEqual([]);
  });

  it.each([
    ["Contact ID", "", "REQUIRED_EXTERNAL_ID", "Required value is missing."],
    ["First Name", "A\u0001B", "FORMAT_CONTROL_CHARACTER", "Value contains a prohibited C0 control character."],
    ["Contact ID", "A".repeat(65), "LENGTH_EXTERNAL_ID", "Value violates the declared length constraint."],
    ["First Name", "A".repeat(101), "LENGTH_FIRST_NAME", "Value violates the declared length constraint."],
    ["Last Name", "A".repeat(101), "LENGTH_LAST_NAME", "Value violates the declared length constraint."],
    ["Email Address", `${"a".repeat(65)}@example.com`, "LENGTH_EMAIL", "Value violates the declared length constraint."],
    ["Phone Number", "+1202555", "LENGTH_PHONE", "Phone must contain 8 to 15 digits after allowed separator removal."],
    ["Company", "A".repeat(201), "LENGTH_COMPANY_NAME", "Value violates the declared length constraint."],
    ["Job Title", "A".repeat(151), "LENGTH_JOB_TITLE", "Value violates the declared length constraint."],
    ["Owner Email", `${"a".repeat(65)}@example.org`, "LENGTH_OWNER_EMAIL", "Value violates the declared length constraint."],
    ["Contact ID", "bad id", "FORMAT_EXTERNAL_ID", "Value violates the declared format constraint."],
    ["Email Address", "bad", "FORMAT_EMAIL", "Value violates the declared format constraint."],
    ["Owner Email", "bad", "FORMAT_OWNER_EMAIL", "Value violates the declared format constraint."],
    ["Created At", "bad", "FORMAT_CREATED_AT", "Value violates the declared format constraint."],
    ["Country", "FR", "FORMAT_COUNTRY_CODE", "Value violates the declared format constraint."],
    ["Phone Number", "bad", "FORMAT_PHONE", "Value violates the declared format constraint."],
    ["Stage", "prospect", "ENUM_LIFECYCLE_STAGE", "Value is not in the declared lifecycle-stage enum."],
  ])("emits stable base code/message %s %s", (field, value, code, message) => {
    expect(errorFor(field, value)).toMatchObject({ code, message });
  });

  it("aggregates fields in stable precedence and stops each field at its first base error", () => {
    const result = normalizeMappedRow({
      ...valid,
      "Contact ID": "",
      "First Name": `A\u0007${"x".repeat(150)}`,
      "Last Name": "",
      Stage: "prospect",
      Country: "fr",
    });
    expect(result.errors.map((error) => error.code)).toEqual([
      "REQUIRED_EXTERNAL_ID",
      "REQUIRED_LAST_NAME",
      "FORMAT_CONTROL_CHARACTER",
      "ENUM_LIFECYCLE_STAGE",
      "FORMAT_COUNTRY_CODE",
    ]);
  });
});
