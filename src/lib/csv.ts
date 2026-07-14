import { parse } from "csv-parse/sync";
import { FileFailure } from "@/lib/admission";

export const REQUIRED_HEADERS = [
  "Contact ID", "First Name", "Last Name", "Email Address", "Phone Number",
  "Company", "Job Title", "Stage", "Owner Email", "Created At", "Country",
] as const;

export interface ParsedSourceRow {
  sourceRecordNumber: number;
  values: string[];
}

export interface ParsedCsv {
  headers: string[];
  ignoredSourceHeaders: string[];
  sourceRows: ParsedSourceRow[];
  parsedLogicalRecords: number;
  ignoredBlankRecords: number;
}

const ASCII_TRIM = /^[\u0009-\u000d\u0020]+|[\u0009-\u000d\u0020]+$/g;
const ASCII_ONLY_WS = /^[\u0009-\u000d\u0020]*$/;
export const trimAscii = (value: string) => value.replace(ASCII_TRIM, "");
const fail = (code: string): never => { throw new FileFailure(code); };

export function parseCsvBytes(input: Uint8Array): ParsedCsv {
  let bytes = input;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    bytes = bytes.slice(3);
  }
  if (bytes.length === 0) return fail("FILE_EMPTY");
  if (bytes.includes(0)) return fail("FILE_NUL_BYTE");

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return fail("FILE_INVALID_UTF8");
  }

  let records: string[][];
  try {
    records = parse(text, {
      bom: false,
      delimiter: ",",
      quote: '"',
      escape: '"',
      relax_column_count: true,
      relax_quotes: false,
      skip_empty_lines: false,
    }) as string[][];
  } catch {
    return fail("FILE_MALFORMED_CSV");
  }

  const rawHeader = records[0] ?? [""];
  const dataRecords = records.slice(1);
  const blankFlags = dataRecords.map((record) => record.every((field) => ASCII_ONLY_WS.test(field)));
  if (dataRecords.some((record, index) => !blankFlags[index] && record.length !== rawHeader.length)) {
    return fail("FILE_RAGGED_RECORD");
  }

  const headers = rawHeader.map(trimAscii);
  if (headers.some((header) => header === "")) return fail("HEADER_BLANK");
  if (new Set(headers).size !== headers.length) return fail("HEADER_DUPLICATE");
  if (REQUIRED_HEADERS.some((required) => !headers.includes(required))) return fail("HEADER_MISSING");

  const sourceRows: ParsedSourceRow[] = [];
  let ignoredBlankRecords = 0;
  dataRecords.forEach((values, index) => {
    if (blankFlags[index]) {
      ignoredBlankRecords += 1;
    } else {
      sourceRows.push({ sourceRecordNumber: index + 1, values });
    }
  });
  if (sourceRows.length === 0) return fail("FILE_NO_DATA_ROWS");
  if (sourceRows.length > 1000) return fail("FILE_TOO_MANY_ROWS");

  const required = new Set<string>(REQUIRED_HEADERS);
  return {
    headers,
    ignoredSourceHeaders: headers.filter((header) => !required.has(header)),
    sourceRows,
    parsedLogicalRecords: dataRecords.length,
    ignoredBlankRecords,
  };
}
