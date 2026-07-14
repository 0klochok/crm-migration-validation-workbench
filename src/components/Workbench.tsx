"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAPPING_PROFILE } from "@/lib/mapping";

type PreviewRow = {
  sourceRecordNumber: number;
  target: Record<string, string>;
  errors: { code: string; message: string }[];
  duplicateGroupIds: string[];
};
type ResultPayload = {
  filenames: { northstarImportCsv: string; exceptionsSafeCsv: string; reconciliationJson: string };
  result: {
    sourceRows: number; acceptedRows: number; rejectedRows: number; duplicateGroups: number;
    ignoredSourceHeaders: string[]; accepted: PreviewRow[]; rejected: PreviewRow[];
  };
  outputs: { northstarImportCsvBase64: string; exceptionsSafeCsvBase64: string; reconciliationJsonBase64: string };
};
type Download = { name: string; url: string };
const PAGE_SIZE = 25;

function groupedAliases(aliases: Readonly<Record<string, string>>) {
  const groups = new Map<string, string[]>();
  Object.entries(aliases).forEach(([source, destination]) => {
    groups.set(destination, [...(groups.get(destination) ?? []), source]);
  });
  return Array.from(groups, ([destination, sources]) => ({ destination, sources }));
}

function filenameHeader(name: string): string {
  const bytes = new TextEncoder().encode(name);
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function blobUrl(base64: string, type: string): string {
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type }));
}

function DownloadLink({ label, download, enabled }: { label: string; download?: Download; enabled: boolean }) {
  return (
    <a
      className={`download ${enabled ? "" : "disabled"}`}
      role="link"
      href={enabled ? download?.url : undefined}
      download={enabled ? download?.name : undefined}
      aria-disabled={enabled ? undefined : "true"}
      onClick={(event) => { if (!enabled) event.preventDefault(); }}
    >{label}</a>
  );
}

function PreviewTable({ kind, rows, page, setPage }: { kind: "Accepted" | "Rejected"; rows: PreviewRow[]; page: number; setPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return (
    <section className="preview" aria-labelledby={`${kind.toLowerCase()}-heading`}>
      <div className="section-title">
        <div><h3 id={`${kind.toLowerCase()}-heading`}>{kind} records</h3><p>{rows.length} total · 25 rows per page</p></div>
        <div className="pager" aria-label={`${kind} pagination`}>
          <button type="button" onClick={() => setPage(page - 1)} disabled={page === 0} aria-label={`Previous ${kind.toLowerCase()} page`}>Previous</button>
          <span>Page {page + 1} of {pages}</span>
          <button type="button" onClick={() => setPage(page + 1)} disabled={page + 1 >= pages} aria-label={`Next ${kind.toLowerCase()} page`}>Next</button>
        </div>
      </div>
      <div className="table-scroll" tabIndex={0} aria-label={`${kind} table horizontal scroll region`}>
        <table aria-label={`${kind} records preview`}>
          <thead><tr><th>Source record</th><th>External ID</th><th>Name</th><th>Email</th><th>Stage</th><th>Country</th><th>Errors</th><th>Duplicate group</th></tr></thead>
          <tbody>
            {visible.length === 0 ? <tr><td colSpan={8}>No {kind.toLowerCase()} records.</td></tr> : visible.map((row) => (
              <tr key={row.sourceRecordNumber}>
                <td>{row.sourceRecordNumber}</td><td>{row.target.external_id}</td>
                <td>{[row.target.first_name, row.target.last_name].filter(Boolean).join(" ")}</td>
                <td>{row.target.email}</td><td>{row.target.lifecycle_stage}</td><td>{row.target.country_code}</td>
                <td>{row.errors.length ? <ul>{row.errors.map((error) => <li key={`${error.code}-${error.message}`}><code>{error.code}</code> — {error.message}</li>)}</ul> : "None"}</td>
                <td>{row.duplicateGroupIds.join(", ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Workbench() {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [payload, setPayload] = useState<ResultPayload | null>(null);
  const [acceptedPage, setAcceptedPage] = useState(0);
  const [rejectedPage, setRejectedPage] = useState(0);
  const [downloads, setDownloads] = useState<Record<string, Download>>({});
  const urls = useRef<string[]>([]);
  const generation = useRef(0);
  const activeRun = useRef<{ token: number; controller: AbortController } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLHeadingElement>(null);

  const revokeUrls = useCallback(() => {
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current = [];
  }, []);
  const invalidateActiveRun = useCallback(() => {
    generation.current += 1;
    activeRun.current?.controller.abort();
    activeRun.current = null;
  }, []);
  const resetRun = useCallback(() => {
    revokeUrls(); setDownloads({}); setPayload(null); setError(null); setAcceptedPage(0); setRejectedPage(0);
  }, [revokeUrls]);
  useEffect(() => () => {
    invalidateActiveRun();
    revokeUrls();
  }, [invalidateActiveRun, revokeUrls]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => { if (payload) resultsRef.current?.focus(); }, [payload]);

  const onSelect = (selected: File | null) => {
    invalidateActiveRun(); resetRun(); setBusy(false); setFile(selected); inputRef.current?.focus();
  };
  const clear = () => {
    invalidateActiveRun(); resetRun(); setBusy(false); setFile(null);
    if (inputRef.current) inputRef.current.value = "";
    inputRef.current?.focus();
  };
  const process = async () => {
    if (!file || busy) return;
    invalidateActiveRun();
    resetRun();
    const token = generation.current;
    const controller = new AbortController();
    activeRun.current = { token, controller };
    const ownsRun = () => activeRun.current?.token === token && !controller.signal.aborted;
    setBusy(true);
    try {
      const response = await fetch("/api/process", {
        method: "POST", body: file,
        headers: { "Content-Type": "text/csv; charset=utf-8", "X-Source-Filename-B64": filenameHeader(file.name) },
        signal: controller.signal,
      });
      if (!ownsRun()) return;
      const body = await response.json();
      if (!ownsRun()) return;
      if (!response.ok) { setError(body.error); return; }
      const next = body as ResultPayload;
      const generated: Record<string, Download> = {};
      const created: string[] = [];
      const addDownload = (key: string, name: string, base64: string, type: string) => {
        const url = blobUrl(base64, type);
        created.push(url);
        generated[key] = { name, url };
      };
      try {
        if (next.result.acceptedRows > 0) addDownload("import", next.filenames.northstarImportCsv, next.outputs.northstarImportCsvBase64, "text/csv;charset=utf-8");
        if (next.result.rejectedRows > 0) addDownload("exceptions", next.filenames.exceptionsSafeCsv, next.outputs.exceptionsSafeCsvBase64, "text/csv;charset=utf-8");
        addDownload("manifest", next.filenames.reconciliationJson, next.outputs.reconciliationJsonBase64, "application/json;charset=utf-8");
      } catch (error) {
        created.forEach((url) => URL.revokeObjectURL(url));
        throw error;
      }
      if (!ownsRun()) {
        created.forEach((url) => URL.revokeObjectURL(url));
        return;
      }
      urls.current = created;
      setDownloads(generated); setPayload(next);
    } catch (caught) {
      if (!ownsRun() || (caught instanceof DOMException && caught.name === "AbortError")) return;
      setError({ code: "INTERNAL_PROCESSING_ERROR", message: "The file could not be processed." });
    } finally {
      if (ownsRun()) {
        activeRun.current = null;
        setBusy(false);
      }
    }
  };

  const mappingRows = useMemo(() => Object.entries(MAPPING_PROFILE.fields), []);
  const countryAliasRows = useMemo(() => groupedAliases(MAPPING_PROFILE.countryAliases), []);
  const lifecycleAliasRows = useMemo(() => groupedAliases(MAPPING_PROFILE.lifecycleAliases), []);
  return (
    <main>
      <header className="hero">
        <div><p className="brand">Northstar migration workbench</p><h1>Validate, normalize, de-duplicate, and reconcile CRM contacts before import</h1><p>Account for every synthetic source row before producing a controlled import package.</p></div>
        <div className="guardrail"><strong>Local-first migration preflight</strong><span>No CRM connection · no persistent row storage</span></div>
      </header>

      <section className="notice" aria-label="Safety boundary"><strong>Synthetic data only.</strong> Use reserved-domain fixtures—not personal, client, or production exports. Maximum 1 MiB and 1,000 nonblank rows.</section>

      <section className="workspace" aria-labelledby="upload-heading">
        <div><h2 id="upload-heading">Run a contacts preflight</h2><p>One raw UTF-8 CSV is checked locally against the fixed fictional Northstar contract.</p></div>
        <div className="upload-row">
          <label className="file-control">Choose synthetic contacts CSV<input ref={inputRef} type="file" accept=".csv,text/csv" onChange={(event) => onSelect(event.target.files?.[0] ?? null)} /></label>
          <span className="filename">{file?.name ?? "No file selected"}</span>
          <button className="primary" type="button" disabled={!file || busy} onClick={process}>{busy ? "Processing…" : "Process CSV"}</button>
          <button type="button" onClick={clear} disabled={!file && !payload && !error}>Clear current run</button>
        </div>
        <p className="status" aria-live="polite">{busy ? "Processing the selected file in request memory…" : "Ready for one bounded local file."}</p>
      </section>

      {error ? <div className="error-summary" role="alert" tabIndex={-1} ref={errorRef}><strong>{error.code}</strong><span>{error.message}</span></div> : null}

      <section className="contract" aria-labelledby="contract-heading">
        <div className="section-title"><div><h2 id="contract-heading">Fixed mapping contract</h2><p><code>{MAPPING_PROFILE.id}</code> → Northstar CRM Contacts Import Contract v1</p></div><span className="locked">Read-only profile</span></div>
        <div className="contract-meta" aria-label="Immutable profile metadata">
          <span>Profile version {MAPPING_PROFILE.version}</span>
          <span>{MAPPING_PROFILE.sourceSchemaId}</span>
          <span>{MAPPING_PROFILE.targetSchemaId}</span>
          <span>Rule version {MAPPING_PROFILE.transformationRuleVersion}</span>
        </div>
        <div className="mapping-grid">{mappingRows.map(([source, target]) => <div key={source}><span>{source}</span><b aria-hidden="true">→</b><code>{target}</code></div>)}</div>
        <div className="contract-details">
          <section><h3>Target requirements</h3>
            <p>Required targets</p><ul aria-label={`Required targets (${MAPPING_PROFILE.requiredTargets.length})`}>{MAPPING_PROFILE.requiredTargets.map((target) => <li key={target}><code>{target}</code></li>)}</ul>
            <p>Optional targets</p><ul aria-label={`Optional targets (${MAPPING_PROFILE.optionalTargets.length})`}>{MAPPING_PROFILE.optionalTargets.map((target) => <li key={target}><code>{target}</code></li>)}</ul>
          </section>
          <section><h3>Exact aliases</h3>
            <p>Country</p><ul aria-label="Country aliases">{countryAliasRows.map(({ destination, sources }) => <li key={destination}>{sources.join(", ")} → {destination}</li>)}</ul>
            <p>Lifecycle</p><ul aria-label="Lifecycle aliases">{lifecycleAliasRows.map(({ destination, sources }) => <li key={destination}>{sources.join(", ")} → {destination}</li>)}</ul>
          </section>
        </div>
        <p className="ignored-policy">Unexpected nonblank headers are ignored by the fixed mapping, shown in results, included in row provenance hashes, and omitted from both output CSV schemas.</p>
        <aside className="machine-limitation" aria-label="Machine-import limitation">
          <strong>Northstar CSV is a value-preserving machine import.</strong>
          <span>Do not open it as an editable spreadsheet; it is not spreadsheet-safe. The exception CSV is the spreadsheet-safe human-inspection output, not an import or original backup.</span>
        </aside>
      </section>

      {payload ? <section className="results" aria-labelledby="results-heading">
        <h2 id="results-heading" ref={resultsRef} tabIndex={-1}>Dry-run results</h2>
        <div className="counts">
          <div><span>Source rows</span><strong>{payload.result.sourceRows}</strong></div>
          <div><span>Accepted</span><strong>{payload.result.acceptedRows}</strong></div>
          <div><span>Rejected</span><strong>{payload.result.rejectedRows}</strong></div>
          <div><span>Duplicate groups</span><strong>{payload.result.duplicateGroups}</strong></div>
        </div>
        <p>Ignored source headers: {payload.result.ignoredSourceHeaders.join(", ") || "none"}</p>
        <PreviewTable kind="Accepted" rows={payload.result.accepted} page={acceptedPage} setPage={setAcceptedPage} />
        <PreviewTable kind="Rejected" rows={payload.result.rejected} page={rejectedPage} setPage={setRejectedPage} />
        <section className="downloads" aria-labelledby="downloads-heading">
          <div><h3 id="downloads-heading">Controlled downloads</h3><p><strong>Machine import — do not open as an editable spreadsheet.</strong> The exception CSV is spreadsheet-safe inspection output, not an import or original backup.</p></div>
          <div className="download-row">
            <DownloadLink label="Northstar machine-import CSV" download={downloads.import} enabled={payload.result.acceptedRows > 0} />
            <DownloadLink label="Safe exception CSV" download={downloads.exceptions} enabled={payload.result.rejectedRows > 0} />
            <DownloadLink label="Reconciliation manifest" download={downloads.manifest} enabled />
          </div>
        </section>
      </section> : <div className="empty-state"><strong>No result package yet.</strong><span>Select a compliant synthetic CSV to preview every outcome.</span></div>}
    </main>
  );
}
