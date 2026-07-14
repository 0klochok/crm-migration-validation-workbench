# CRM Migration Validation Workbench

A local-first preflight for operations specialists and migration engineers who need to validate, normalize, de-duplicate, and reconcile a contacts CSV before import. It turns one synthetic legacy export into an accounted, reviewable package for the fictional **Northstar CRM Contacts Import Contract v1**.

![Workbench overview](docs/assets/workbench-overview.png)

![Mixed-file results and controlled downloads](docs/assets/workbench-results.png)

## The problem

CRM imports often fail late: headers drift, values normalize inconsistently, duplicates are handled opaquely, and rejected rows lose their connection to the source. This workbench makes those risks visible before an import by applying one immutable mapping and accounting for every nonblank source row.

The workflow is deliberately narrow:

1. Select one UTF-8 contacts CSV containing synthetic data.
2. Validate admission, CSV structure, headers, field rules, and duplicate keys.
3. Review accepted and rejected outcomes with deterministic reconciliation.
4. Download only the outputs that apply to the run.

The three outputs are:

- **Northstar machine-import CSV** — accepted normalized contacts only. It preserves import values and must not be opened as an editable spreadsheet.
- **Spreadsheet-safe exception CSV** — rejected source values, stable error codes, duplicate groups, and explicit formula neutralization for human inspection. It is not an import file or byte-original backup.
- **Reconciliation JSON** — source/output counts, ignored headers, file and row hashes, output filenames, profile versions, and one outcome per source row.

## Mixed synthetic example

[`tests/fixtures/mixed.csv`](tests/fixtures/mixed.csv) produces:

| Source rows | Accepted | Rejected | Duplicate groups |
|---:|---:|---:|---:|
| 4 | 1 | 3 | 1 |

Source records 2 and 3 share `SYN-DUP` and become `DG-001`. Record 4 is rejected by six declared field rules. The extra `Formula Note` header is reported and included in provenance hashes, but omitted from both output CSV schemas.

The generated examples are committed for inspection:

- [`examples/mixed.northstar-import.csv`](examples/mixed.northstar-import.csv)
- [`examples/mixed.exceptions-safe.csv`](examples/mixed.exceptions-safe.csv)
- [`examples/mixed.reconciliation.json`](examples/mixed.reconciliation.json)

## Technical highlights

- Bounded raw-body admission before full buffering: 1 MiB maximum plus one detection byte.
- Strict UTF-8, RFC 4180 parsing, header precedence, logical-record accounting, and a 1,000-row limit.
- Pure TypeScript business rules for mapping, normalization, validation, connected-component duplicate groups, reconciliation, and exact serialization.
- Deterministic ordering, stable error catalogs, fixed output schemas, and source/row SHA-256 provenance.
- React-memory ownership with abortable requests, generation tokens, conditional object URLs, and explicit URL revocation.
- Same-origin loopback enforcement, generic internal errors, no row logging, no application persistence, and no non-loopback runtime dependency.
- Keyboard-operable controls, visible focus, independent 25-row pagination, non-color status, and horizontally contained table regions.

```text
browser File bytes
  -> POST /api/process (Host/Origin + bounded stream admission)
  -> strict CSV parser
  -> immutable mapping + normalize/validate
  -> connected duplicate groups + accepted/rejected partitions
  -> exact CSV/JSON serializers
  -> in-memory previews + controlled object-URL downloads
```

See [`docs/product-contract.md`](docs/product-contract.md) for behavior and [`docs/architecture.md`](docs/architecture.md) for design rationale.

## Claim and privacy boundary

This repository contains **synthetic data only**. Example emails use reserved `example.com`, `example.org`, or `example.net` domains, and accepted durable example phones use the reserved `+1 202-555-0100`–`0199` construction.

Northstar is fictional. The project is not connected to a CRM and does not claim import readiness or implementation experience for any real provider. Processing is local-only at `http://127.0.0.1:3000`; application row data is not persisted. Do not select personal, client, production, credential-bearing, or copied CRM exports.

## Setup

Prerequisites:

- Node.js `24.16.0`
- pnpm `11.7.0`
- installed system Google Chrome for E2E; do not download a Playwright browser

Install the exact locked graph without lifecycle scripts:

```powershell
pnpm install --frozen-lockfile --ignore-scripts
```

Confirm that the only blocked lifecycle builds are the two expected packages:

```powershell
node -e "const fs=require('fs'); const m=JSON.parse(fs.readFileSync('node_modules/.modules.yaml','utf8')); const expected=['sharp@0.34.5','unrs-resolver@1.12.2']; console.log(JSON.stringify(m.pendingBuilds)); if(JSON.stringify(m.pendingBuilds)!==JSON.stringify(expected)) process.exit(1)"
pnpm peers check
```

Start locally only after the exact port is free:

```powershell
node scripts/check-port.mjs
pnpm dev
```

Open `http://127.0.0.1:3000`. The precheck never kills a listener or selects another address or port.

## Validation

Run the individual checks and then the complete aggregate:

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm e2e
pnpm validate
pnpm audit
```

### Release-candidate results

Validated from a clean dependency state on 2026-07-13 with Node `24.16.0`, pnpm `11.7.0`, and installed system Google Chrome:

- Frozen script-disabled install: pass; no `pnpm-workspace.yaml` created.
- Blocked lifecycle builds: exactly `sharp@0.34.5` and `unrs-resolver@1.12.2`.
- Peer inspection: pass; no peer dependency issues.
- Lint and TypeScript: pass.
- Vitest: 7 files, 258 tests passed, none failed or skipped.
- Production build: pass.
- Playwright: 2 installed-system-Chrome E2E tests passed, none failed or skipped.
- Aggregate `pnpm validate`: pass with the same 258 + 2 test counts.
- Audit: one known moderate Next → PostCSS advisory only; see the disclosure below.
- Production screenshot inspection: 1440px wide, no development badge, clipping, collision, page-level overflow, console error, or non-loopback request.

## Known limitations

- One contacts entity, one source schema, one immutable mapping, and one fictional target.
- CSV only; no XLSX, ZIP, URL input, interactive mapping, fuzzy matching, provider adapter, authentication, or live import.
- Maximum 1 MiB and 1,000 nonblank source rows; this is not a production-scale migration service.
- No saved runs, database, multi-user behavior, background work, hosted security/availability claim, deployment, or hosted demo.
- The machine-import CSV is intentionally not spreadsheet-safe; use the exception CSV for editable inspection.

## Dependency disclosure

This is a **source-only release with no deployment**. Exact `next@16.2.10` remains the current stable framework baseline and transitively pins PostCSS `8.4.31`, which is reported under `GHSA-qx2v-qp2m-jg93`. No stable Next patch currently removes that nested advisory. The application uses static project-authored CSS and performs no untrusted or runtime CSS processing, but the advisory must be reassessed before any deployment, client use, or runtime CSS feature.

Direct Tailwind/PostCSS build tooling is absent because the authored stylesheet does not use it. The nested Next advisory remains and is not suppressed, overridden, downgraded, or represented as fixed.

## License

MIT — see [`LICENSE`](LICENSE). Copyright © 2026 Oleksandr Klochok.
