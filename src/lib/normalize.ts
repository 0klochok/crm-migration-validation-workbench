import { MAPPING_PROFILE, TARGET_FIELDS } from "@/lib/mapping";
import { trimAscii } from "@/lib/csv";

export interface TargetRow {
  external_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  company_name: string;
  job_title: string;
  lifecycle_stage: string;
  owner_email: string;
  created_at: string;
  country_code: string;
}

export interface RowError {
  code: string;
  field: keyof TargetRow;
  message: string;
}

interface RankedError extends RowError { rank: number; fieldRank: number }

const required = new Set(MAPPING_PROFILE.requiredTargets);
const lengths: Partial<Record<keyof TargetRow, number>> = {
  external_id: 64, first_name: 100, last_name: 100, email: 254,
  company_name: 200, job_title: 150, owner_email: 254,
};
const requiredCodes: Partial<Record<keyof TargetRow, string>> = {
  external_id: "REQUIRED_EXTERNAL_ID", first_name: "REQUIRED_FIRST_NAME",
  last_name: "REQUIRED_LAST_NAME", email: "REQUIRED_EMAIL",
  lifecycle_stage: "REQUIRED_LIFECYCLE_STAGE", owner_email: "REQUIRED_OWNER_EMAIL",
  created_at: "REQUIRED_CREATED_AT", country_code: "REQUIRED_COUNTRY_CODE",
};
const lengthCodes: Partial<Record<keyof TargetRow, string>> = {
  external_id: "LENGTH_EXTERNAL_ID", first_name: "LENGTH_FIRST_NAME",
  last_name: "LENGTH_LAST_NAME", email: "LENGTH_EMAIL", phone: "LENGTH_PHONE",
  company_name: "LENGTH_COMPANY_NAME", job_title: "LENGTH_JOB_TITLE",
  owner_email: "LENGTH_OWNER_EMAIL",
};
const formatCodes: Partial<Record<keyof TargetRow, string>> = {
  external_id: "FORMAT_EXTERNAL_ID", email: "FORMAT_EMAIL", phone: "FORMAT_PHONE",
  owner_email: "FORMAT_OWNER_EMAIL", created_at: "FORMAT_CREATED_AT",
  country_code: "FORMAT_COUNTRY_CODE", lifecycle_stage: "ENUM_LIFECYCLE_STAGE",
};
const C0 = /[\u0000-\u001f]/;
const EMAIL_LOCAL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

function message(code: string): string {
  if (code.startsWith("REQUIRED_")) return "Required value is missing.";
  if (code === "FORMAT_CONTROL_CHARACTER") return "Value contains a prohibited C0 control character.";
  if (code === "LENGTH_PHONE") return "Phone must contain 8 to 15 digits after allowed separator removal.";
  if (code.startsWith("LENGTH_")) return "Value violates the declared length constraint.";
  if (code === "ENUM_LIFECYCLE_STAGE") return "Value is not in the declared lifecycle-stage enum.";
  return "Value violates the declared format constraint.";
}

function validEmail(value: string): boolean {
  const parts = value.split("@");
  if (parts.length !== 2) return false;
  const [local = "", domain = ""] = parts;
  if (!local || !EMAIL_LOCAL.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (domain.length > 253) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && labels.every((label) => DOMAIN_LABEL.test(label));
}

function canonicalTimestamp(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6]);
  const fraction = (match[7] ?? "").padEnd(3, "0");
  const millis = Number(fraction || "0");
  const offsetHour = Number(match[10] ?? "0"), offsetMinute = Number(match[11] ?? "0");
  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 || offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) return null;
  const days = new Date(Date.UTC(2000, month, 0)).getUTCDate();
  const leapDays = month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : days;
  if (day < 1 || day > leapDays) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millis);
  const sign = match[9] === "-" ? -1 : 1;
  date.setTime(date.getTime() - sign * (offsetHour * 60 + offsetMinute) * 60_000);
  const utcYear = date.getUTCFullYear();
  if (utcYear < 1 || utcYear > 9999) return null;
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  return `${pad(utcYear, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.${pad(date.getUTCMilliseconds(), 3)}Z`;
}

export function normalizeMappedRow(source: Record<string, string>) {
  const raw: TargetRow = Object.fromEntries(
    Object.entries(MAPPING_PROFILE.fields).map(([sourceField, targetField]) => [targetField, source[sourceField] ?? ""]),
  ) as unknown as TargetRow;
  const target = {} as TargetRow;
  for (const field of TARGET_FIELDS) {
    const base = trimAscii(raw[field]);
    target[field] = (["first_name", "last_name", "company_name", "job_title"].includes(field) ? base.normalize("NFC") : base) as never;
  }
  target.email = target.email.toLowerCase();
  target.owner_email = target.owner_email.toLowerCase();
  const country = MAPPING_PROFILE.countryAliases[target.country_code.toLowerCase() as keyof typeof MAPPING_PROFILE.countryAliases];
  const stage = MAPPING_PROFILE.lifecycleAliases[target.lifecycle_stage.toLowerCase() as keyof typeof MAPPING_PROFILE.lifecycleAliases];
  const timestamp = canonicalTimestamp(target.created_at);
  const phoneStripped = target.phone.replace(/[ .()\-]/g, "");

  const errors: RankedError[] = [];
  const add = (field: keyof TargetRow, code: string, rank: number) => errors.push({ code, field, message: message(code), rank, fieldRank: TARGET_FIELDS.indexOf(field) });
  const validBase = new Set<keyof TargetRow>();

  for (const field of TARGET_FIELDS) {
    const value = target[field];
    if (required.has(field) && value === "") { add(field, requiredCodes[field]!, 0); continue; }
    if (value === "") { validBase.add(field); continue; }
    if (C0.test(value)) { add(field, "FORMAT_CONTROL_CHARACTER", 1); continue; }
    const max = lengths[field];
    const emailLocalTooLong = (field === "email" || field === "owner_email") && value.split("@").length === 2 && Array.from(value.split("@")[0]!).length > 64;
    if ((max !== undefined && Array.from(value).length > max) || emailLocalTooLong) { add(field, lengthCodes[field]!, 2); continue; }
    let ok = true;
    if (field === "external_id") ok = /^[A-Za-z0-9_-]+$/.test(value);
    else if (field === "email" || field === "owner_email") ok = validEmail(value);
    else if (field === "phone") {
      const shape = /^\+[1-9][0-9]*$/.test(phoneStripped);
      if (shape && (phoneStripped.length - 1 < 8 || phoneStripped.length - 1 > 15)) { add(field, "LENGTH_PHONE", 2); continue; }
      ok = shape;
    } else if (field === "lifecycle_stage") ok = Boolean(stage);
    else if (field === "created_at") ok = Boolean(timestamp);
    else if (field === "country_code") ok = Boolean(country);
    if (!ok) { add(field, formatCodes[field]!, 3); continue; }
    validBase.add(field);
  }

  target.phone = target.phone === "" ? "" : phoneStripped;
  if (stage) target.lifecycle_stage = stage;
  if (country) target.country_code = country;
  if (timestamp) target.created_at = timestamp;
  errors.sort((a, b) => a.rank - b.rank || a.fieldRank - b.fieldRank);
  return {
    target,
    errors: errors.map((error) => ({ code: error.code, field: error.field, message: error.message })),
    validExternalId: validBase.has("external_id"),
    validEmail: validBase.has("email"),
  };
}
