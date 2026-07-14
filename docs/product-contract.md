# Product contract

## Purpose and claim boundary

The workbench performs a local, stateless preflight of one synthetic legacy contacts CSV against the fictional **Northstar CRM Contacts Import Contract v1**. It accounts for every nonblank source row before any import. It does not connect to a CRM, perform a live import, or establish readiness or experience for a real provider.

Use only visibly synthetic data. Public fixtures use reserved email domains (`example.com`, `example.org`, `example.net`) and reserved fixture-phone numbers. Do not use personal, client, production, credential-bearing, or copied CRM data.

## Input admission

- One raw UTF-8 CSV request; multipart input is not used.
- Maximum 1,048,576 bytes and 1,000 nonblank data rows.
- Exact local Host and Origin: `127.0.0.1:3000` and `http://127.0.0.1:3000`.
- Content type is `text/csv` with no parameter or exactly `charset=utf-8`, compared case-insensitively.
- Filename is an unpadded base64url UTF-8 basename, at most 128 Unicode code points, with a case-insensitive `.csv` suffix and no path/control characters.
- Declared oversize is rejected before body consumption; missing or dishonest length is still bounded while streaming.

The route returns only the first applicable file error in this order:

1. `FILE_NAME_INVALID`
2. `FILE_TYPE_INVALID`
3. `FILE_TOO_LARGE`
4. `FILE_EMPTY`
5. `FILE_NUL_BYTE`
6. `FILE_INVALID_UTF8`
7. `FILE_MALFORMED_CSV`
8. `FILE_RAGGED_RECORD`
9. `HEADER_BLANK`
10. `HEADER_DUPLICATE`
11. `HEADER_MISSING`
12. `FILE_NO_DATA_ROWS`
13. `FILE_TOO_MANY_ROWS`

Unexpected failures return only `INTERNAL_PROCESSING_ERROR`. Foreign/missing origin values return a generic request rejection.

## CSV and header semantics

The parser removes at most one leading UTF-8 BOM, rejects NUL, decodes UTF-8 fatally, and parses strict comma/double-quote RFC 4180 records. Quoted CR/LF stays inside one logical record; a final line ending does not add a record.

Every nonblank data record must match the header width. A record is blank only when every field is empty or contains only HT, LF, VT, FF, CR, or SPACE. Blank records are counted but do not become source rows. `source_record_number` is the one-based logical data-record position after the header, including ignored blanks.

Required source headers, in mapping order:

1. `Contact ID`
2. `First Name`
3. `Last Name`
4. `Email Address`
5. `Phone Number`
6. `Company`
7. `Job Title`
8. `Stage`
9. `Owner Email`
10. `Created At`
11. `Country`

Headers are trimmed only with the six ASCII whitespace characters and compared case-sensitively. Blank and duplicate canonical headers fail before missing-header evaluation. Unexpected nonblank headers are accepted, reported in source order, included in row hashes, and omitted from both output CSV schemas.

## Immutable mapping

Profile `legacy-contacts-to-northstar-v1`, version `1.0.0`, maps source schema `legacy-contacts-v1` to target schema `northstar-contacts-import-v1` under transformation rule version `1.0.0`.

| Source | Target | Required |
|---|---|---|
| Contact ID | `external_id` | Yes |
| First Name | `first_name` | Yes |
| Last Name | `last_name` | Yes |
| Email Address | `email` | Yes |
| Phone Number | `phone` | No |
| Company | `company_name` | No |
| Job Title | `job_title` | No |
| Stage | `lifecycle_stage` | Yes |
| Owner Email | `owner_email` | Yes |
| Created At | `created_at` | Yes |
| Country | `country_code` | Yes |

Target CSV columns use exactly that order. Empty optional values remain empty cells.

## Transformation and validation

Pipeline order is fixed: preserve source record/hash, trim mapped fields, NFC-normalize Unicode text fields, normalize field values, apply base validation, form duplicates from valid keys, classify, partition in source order, then serialize and assert accounting.

- External ID: case/leading-zero preserving, 1–64 code points, `[A-Za-z0-9_-]+`.
- Names: required, NFC, no C0 controls, 1–100 code points.
- Company/title: optional, NFC, no C0 controls, maximum 200/150 code points.
- Email/owner: lowercase, required, maximum 254 code points and 64-code-point local part, strict ASCII local/domain grammar.
- Timestamp: required uppercase zoned ISO form with 0–3 fraction digits, real Gregorian date, bounded offset, no leap second, emitted as UTC milliseconds.
- Country aliases: `ua|ukraine→UA`, `sk|slovakia→SK`, `us|usa|united states→US`, `gb|uk|united kingdom→GB`, `de|germany→DE`, `pl|poland→PL`.
- Lifecycle aliases: `lead|new→lead`, `qualified|mql→qualified`, `customer|client→customer`.
- Phone: optional; removes only ASCII space, `.`, `-`, `(`, `)`, then requires one leading `+`, a nonzero first digit, and 8–15 digits. No country code is inferred.

All length rules use Unicode code points after transformation except the phone digit count. Per-field base precedence is required, prohibited control, length, then format/enum. At most one base error is emitted per field. Errors have stable codes/messages and deterministic catalog/field order, followed by duplicate external-ID and duplicate-email errors.

## Duplicate and accounting rules

Valid external IDs compare case-sensitively; valid normalized emails compare lowercase. Invalid or missing keys do not participate. Edges from shared valid keys form connected components, including transitive mixed-key overlap. Components of at least two rows receive stable identifiers in ascending source-record order. Every component member is rejected; there is no winner.

Each source-row SHA-256 hashes the UTF-8 bytes of compact native `JSON.stringify` over the original parsed value array, including ignored-header values.

Required accounting:

- parsed logical records = ignored blanks + source rows;
- source rows = accepted + rejected;
- one outcome per source row;
- accepted outcomes map one-to-one to target rows only;
- rejected outcomes map one-to-one to exception rows only.

## Output contract

Safe output basenames are NFC-normalized, reduced to `[A-Za-z0-9._-]`, collapsed/trimmed, limited to 64 characters, and fall back to `migration`.

### Northstar machine-import CSV

Filename: `<base>.northstar-import.csv`. Contains accepted normalized rows only in exact target order. UTF-8, no BOM, LF, one final LF, minimal quoting. It preserves valid leading `+` values and is not spreadsheet-safe.

### Spreadsheet-safe exception CSV

Filename: `<base>.exceptions-safe.csv`. Contains rejected records in source order, the eleven required-source values before business normalization, error codes/messages, duplicate groups, and neutralized-field identifiers. Formula-like values after leading ASCII spaces—and raw tab/CR starts—receive one leading ASCII apostrophe. It is inspection output, not an import or original backup.

### Reconciliation manifest

Filename: `<base>.reconciliation.json`. Contains profile/schema/rule versions, safe source filename, source hash, logical/source/partition counts, ignored headers, duplicate-group count, output filenames, UTC generation time, and ordered row outcomes with source-row hash, status, output-row mappings, errors, and duplicate groups. JSON is two-space indented with one final LF.

## UI and runtime behavior

The one-page interface keeps the fixed mapping, required/optional targets, aliases, ignored-header policy, and output-safety distinction visible. It provides processing, file-error, success, accepted/rejected preview, independent 25-row pagination, and controlled download states.

Controls are keyboard-operable with visible focus and non-color state. Failures focus the assertive summary; success focuses the results heading. Clear and replacement remove prior state, abort obsolete work, revoke every object URL, reset pagination, and return focus to the file selector.

Application state lives only in React/request memory. There is no local/session storage written by application code, IndexedDB, Cache API, cookie, service worker, temp row file, persistent server state, or non-loopback runtime request. Source-derived values render as text.
