# Architecture

## System boundary

The workbench is one local Next.js application with a React page and one same-origin Node route. It accepts a bounded CSV byte stream, runs deterministic TypeScript business rules, and returns an in-memory preview plus three possible download payloads. There is no database, provider adapter, authentication layer, telemetry, remote asset, or non-loopback runtime dependency.

```text
File selected in browser
  -> raw POST /api/process
  -> origin + filename + content-type + byte admission
  -> CSV structure and header validation
  -> fixed mapping and field normalization
  -> base validation and connected duplicate components
  -> accepted/rejected classification and reconciliation ledger
  -> exact Northstar CSV, exception CSV, and manifest serialization
  -> React-memory preview and controlled downloads
```

## Module ownership

| Module | Responsibility |
|---|---|
| `src/app/api/process/route.ts` | Same-origin request boundary, bounded-body orchestration, no-store JSON responses, and generic failure mapping. |
| `src/lib/admission.ts` | Filename header grammar, content type, Host/Origin checks, and streaming byte cap. |
| `src/lib/csv.ts` | BOM/NUL/UTF-8 handling, strict CSV parsing, header precedence, blank logical records, and row limits. |
| `src/lib/mapping.ts` | Immutable versioned source-to-target profile, requiredness, and exact aliases. |
| `src/lib/normalize.ts` | Deterministic trimming, NFC, field normalization, validation, error precedence, and canonical timestamps. |
| `src/lib/pipeline.ts` | Source-row hashes, duplicate connected components, classification, ordered partitions, and accounting invariants. |
| `src/lib/serialize.ts` | Safe filenames, exact CSV schemas/quoting, spreadsheet neutralization, and ordered reconciliation JSON. |
| `src/components/Workbench.tsx` | In-memory request ownership, accessible UI state, previews, pagination, and object-URL lifecycle. |

Pure transformation rules stay under `src/lib`; the UI does not own business transformations.

## Request and memory lifecycle

The browser sends the selected `File` as raw request bytes with:

- `Content-Type: text/csv; charset=utf-8`
- `X-Source-Filename-B64`: strict unpadded base64url UTF-8 basename

The route checks exact `Host` and `Origin`, rejects a declared oversize request before body consumption, and streams no more than 1,048,577 detection bytes. Only an admitted file is decoded and parsed. Server state is request-scoped.

Each client run owns an `AbortController` and a monotonically increasing generation token. Clear, replacement, and unmount invalidate the owner before cleanup. Every post-await state update verifies current ownership, preventing a stale response from restoring results or creating downloads.

Successful output bytes are decoded into browser `Blob` objects only for the current run. The import URL exists only when accepted rows exist; the exception URL exists only when rejected rows exist; the manifest URL exists for every successful run. All created URLs are tracked and revoked on rerun, replacement, clear, or unmount.

## Duplicate and reconciliation design

Valid normalized external IDs and emails create undirected duplicate edges. A union-find structure builds connected components, including transitive overlap across the two key types. Components of two or more rows receive stable `DG-001`, `DG-002`, … identifiers in source-record order. Every component member is rejected; there is no implicit winner.

The pipeline asserts:

- parsed logical records = ignored blank records + source rows;
- source rows = accepted rows + rejected rows;
- one outcome exists for every source row;
- accepted outcomes map one-to-one to target rows only;
- rejected outcomes map one-to-one to exception rows only.

## Serialization decisions

Explicit serializers are used instead of spreadsheet abstractions because byte shape is part of the contract: UTF-8 without BOM, LF records, one final LF, stable column order, minimal CSV quoting, and deterministic JSON key insertion order.

The Northstar CSV preserves normalized machine-import values, including a leading `+`; it is not spreadsheet-safe. The exception CSV is for human inspection and neutralizes formula-like source values while listing exactly which fields were changed. Source-file and source-row SHA-256 values provide reconciliation provenance without logging row content.

## Security and privacy properties

- Runtime origin is exactly `http://127.0.0.1:3000`.
- Foreign or missing Host/Origin values receive a generic rejection and no CORS allowance.
- Internal failures return a generic code without stack, path, filename, row, request body, or output bytes.
- Source-derived UI values are rendered as React text.
- Application code writes no local/session storage, IndexedDB, Cache API, cookie, service worker, temp row file, or server-side persistence.
- E2E blocks non-loopback requests and verifies storage, console, overflow, focus, downloads, and foreign-origin behavior in installed system Chrome.

## Dependency and build decisions

Direct dependency pins are exact and the package remains private. Installation is frozen and script-disabled; `sharp@0.34.5` and `unrs-resolver@1.12.2` remain blocked rather than approved or rebuilt.

The interface uses one plain authored stylesheet. Direct Tailwind, direct PostCSS, and the Tailwind PostCSS adapter are unnecessary and omitted. Next `16.2.10` still contains nested PostCSS `8.4.31`; the source-only/no-deployment disclosure in the README remains applicable.

Playwright uses installed system Google Chrome, owns all generated E2E output under ignored `test-results/` or `playwright-report/`, starts no reusable external server, and targets only `127.0.0.1:3000` after the portable port precheck.
