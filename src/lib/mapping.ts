const fields = Object.freeze({
  "Contact ID": "external_id",
  "First Name": "first_name",
  "Last Name": "last_name",
  "Email Address": "email",
  "Phone Number": "phone",
  Company: "company_name",
  "Job Title": "job_title",
  Stage: "lifecycle_stage",
  "Owner Email": "owner_email",
  "Created At": "created_at",
  Country: "country_code",
} as const);

export const TARGET_FIELDS = Object.freeze(Object.values(fields));

export const MAPPING_PROFILE = Object.freeze({
  id: "legacy-contacts-to-northstar-v1",
  version: "1.0.0",
  sourceSchemaId: "legacy-contacts-v1",
  targetSchemaId: "northstar-contacts-import-v1",
  transformationRuleVersion: "1.0.0",
  fields,
  requiredTargets: Object.freeze([
    "external_id", "first_name", "last_name", "email", "lifecycle_stage",
    "owner_email", "created_at", "country_code",
  ]),
  optionalTargets: Object.freeze(["phone", "company_name", "job_title"]),
  countryAliases: Object.freeze({
    ua: "UA", ukraine: "UA", sk: "SK", slovakia: "SK", us: "US", usa: "US",
    "united states": "US", gb: "GB", uk: "GB", "united kingdom": "GB",
    de: "DE", germany: "DE", pl: "PL", poland: "PL",
  }),
  lifecycleAliases: Object.freeze({
    lead: "lead", new: "lead", qualified: "qualified", mql: "qualified",
    customer: "customer", client: "customer",
  }),
  transformationRules: Object.freeze([
    "source-row-sha256-v1", "ascii-trim-v1", "unicode-nfc-v1", "field-normalization-v1",
    "base-validation-v1", "connected-duplicates-v1", "classification-v1", "serialization-v1",
  ]),
});
