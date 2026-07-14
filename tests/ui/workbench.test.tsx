import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workbench } from "@/components/Workbench";

const accepted = Array.from({ length: 26 }, (_, index) => ({
  sourceRecordNumber: index + 1,
  target: { external_id: `SYN-${index + 1}`, first_name: "Synthetic", last_name: "Contact", email: `contact${index + 1}@example.com`, lifecycle_stage: "lead", country_code: "US" },
  errors: [], duplicateGroupIds: [],
}));

const rejected = Array.from({ length: 26 }, (_, index) => ({
  sourceRecordNumber: index + 27,
  target: { external_id: `REJ-${index + 1}`, first_name: "Rejected", last_name: "Contact", email: `rejected${index + 1}@example.net`, lifecycle_stage: "lead", country_code: "US" },
  errors: [{ code: "REQUIRED_FIRST_NAME", message: "Required value is missing." }], duplicateGroupIds: [],
}));

const payload = {
  filenames: { northstarImportCsv: "synthetic.northstar-import.csv", exceptionsSafeCsv: "synthetic.exceptions-safe.csv", reconciliationJson: "synthetic.reconciliation.json" },
  result: { sourceRows: 26, acceptedRows: 26, rejectedRows: 0, duplicateGroups: 0, ignoredSourceHeaders: ["Legacy Note"], accepted, rejected: [] },
  outputs: { northstarImportCsvBase64: "YQ==", exceptionsSafeCsvBase64: "Yg==", reconciliationJsonBase64: "e30K" },
};

const response = (value: unknown = payload) => new Response(JSON.stringify(value), {
  status: 200,
  headers: { "content-type": "application/json" },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const upload = async (user: ReturnType<typeof userEvent.setup>, name = "synthetic.csv") => {
  const input = screen.getByLabelText("Choose synthetic contacts CSV");
  const file = new File(["synthetic"], name, { type: "text/csv" });
  await user.upload(input, file);
  return { input, file };
};

describe("one-page workbench", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));
    let objectUrl = 0;
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => `blob:${++objectUrl}`) });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("shows the fixed contract, safety boundary, and exact initial download states", () => {
    render(<Workbench />);
    expect(screen.getByRole("heading", { name: /Validate, normalize, de-duplicate, and reconcile CRM contacts before import/i })).toBeInTheDocument();
    expect(screen.getByText("Local-first migration preflight", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("legacy-contacts-to-northstar-v1")).toBeInTheDocument();
    expect(screen.getByText(/Northstar CRM Contacts Import Contract v1/)).toBeInTheDocument();
    expect(screen.getByText(/synthetic data only/i)).toBeInTheDocument();
    expect(screen.getByText(/1 MiB.*1,000/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Process CSV" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: /Northstar machine-import/i })).not.toBeInTheDocument();
  });

  it("persistently exposes the complete immutable mapping and output-safety contract", () => {
    render(<Workbench />);
    const contract = screen.getByRole("region", { name: "Fixed mapping contract" });

    for (const value of [
      "legacy-contacts-to-northstar-v1", "Profile version 1.0.0",
      "legacy-contacts-v1", "northstar-contacts-import-v1", "Rule version 1.0.0",
    ]) expect(within(contract).queryByText(value, { exact: true }), value).not.toBeNull();

    const required = within(contract).getByRole("list", { name: "Required targets (8)" });
    for (const target of [
      "external_id", "first_name", "last_name", "email", "lifecycle_stage",
      "owner_email", "created_at", "country_code",
    ]) expect(within(required).getByText(target, { exact: true })).toBeInTheDocument();

    const optional = within(contract).getByRole("list", { name: "Optional targets (3)" });
    for (const target of ["phone", "company_name", "job_title"])
      expect(within(optional).getByText(target, { exact: true })).toBeInTheDocument();

    const country = within(contract).getByRole("list", { name: "Country aliases" });
    for (const alias of [
      "ua, ukraine → UA", "sk, slovakia → SK", "us, usa, united states → US",
      "gb, uk, united kingdom → GB", "de, germany → DE", "pl, poland → PL",
    ]) expect(within(country).getByText(alias, { exact: true })).toBeInTheDocument();

    const lifecycle = within(contract).getByRole("list", { name: "Lifecycle aliases" });
    for (const alias of [
      "lead, new → lead", "qualified, mql → qualified", "customer, client → customer",
    ]) expect(within(lifecycle).getByText(alias, { exact: true })).toBeInTheDocument();

    expect(screen.getByText("Northstar CSV is a value-preserving machine import.", { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/do not open it as an editable spreadsheet/i)).toBeInTheDocument();
    expect(screen.getByText(/not spreadsheet-safe/i)).toBeInTheDocument();
    expect(screen.getByText(/spreadsheet-safe human-inspection output, not an import or original backup/i)).toBeInTheDocument();
  });

  it("processes raw bytes, focuses results, paginates 25 rows, and clears/revokes URLs", async () => {
    const user = userEvent.setup();
    render(<Workbench />);
    const { input, file } = await upload(user);
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    const results = await screen.findByRole("heading", { name: "Dry-run results" });
    expect(results).toHaveFocus();
    expect(fetch).toHaveBeenCalledWith("/api/process", expect.objectContaining({ method: "POST", body: file }));
    expect(screen.getAllByText("26", { selector: "strong" }).length).toBeGreaterThan(0);
    const table = screen.getByRole("table", { name: "Accepted records preview" });
    expect(within(table).getAllByRole("row")).toHaveLength(26);
    await user.click(screen.getByRole("button", { name: "Next accepted page" }));
    expect(within(table).getByText("SYN-26")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Northstar machine-import/i })).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("link", { name: /Safe exception CSV/i })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("link", { name: /Reconciliation manifest/i })).not.toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: "Clear current run" }));
    expect(input).toHaveFocus();
    expect(screen.queryByRole("heading", { name: "Dry-run results" })).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it("focuses a file error and creates no downloads", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "FILE_INVALID_UTF8", message: "The file could not be processed." } }), { status: 400 }));
    const user = userEvent.setup();
    render(<Workbench />);
    await user.upload(screen.getByLabelText("Choose synthetic contacts CSV"), new File(["x"], "bad.csv", { type: "text/csv" }));
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(alert).toHaveTextContent("FILE_INVALID_UTF8");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("clears while processing, aborts ownership, focuses the selector, and ignores obsolete resolution", async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    render(<Workbench />);
    const { input } = await upload(user, "first.csv");
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    const signal = (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).signal as AbortSignal;

    await user.click(screen.getByRole("button", { name: "Clear current run" }));
    expect(signal.aborted).toBe(true);
    expect(input).toHaveFocus();
    expect(input).toHaveValue("");
    expect(screen.getByText("No file selected")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Dry-run results" })).not.toBeInTheDocument();

    pending.resolve(response());
    await waitFor(() => expect(screen.getByText("No file selected")).toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: "Dry-run results" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Process CSV" })).toHaveTextContent("Process CSV");
  });

  it("replaces while processing, aborts the old run, focuses the selector, and lets only the replacement run", async () => {
    const first = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(first.promise).mockResolvedValueOnce(response());
    const user = userEvent.setup();
    render(<Workbench />);
    await upload(user, "first.csv");
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    const firstSignal = (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).signal as AbortSignal;

    const { input } = await upload(user, "second.csv");
    expect(firstSignal.aborted).toBe(true);
    expect(input).toHaveFocus();
    expect(screen.getByText("second.csv")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Dry-run results" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Process CSV" })).toBeEnabled();

    first.resolve(response());
    await waitFor(() => expect(screen.getByText("second.csv")).toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: "Dry-run results" })).not.toBeInTheDocument();
    expect(URL.createObjectURL).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    expect(await screen.findByRole("heading", { name: "Dry-run results" })).toBeInTheDocument();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it("replaces a completed success by revoking every prior URL once and resetting results, downloads, and pages", async () => {
    const mixed = {
      ...payload,
      result: { ...payload.result, sourceRows: 52, acceptedRows: 26, rejectedRows: 26, accepted, rejected },
    };
    vi.mocked(fetch).mockResolvedValueOnce(response(mixed)).mockResolvedValueOnce(response());
    const user = userEvent.setup();
    render(<Workbench />);
    await upload(user, "first.csv");
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    await screen.findByRole("heading", { name: "Dry-run results" });
    await user.click(screen.getByRole("button", { name: "Next accepted page" }));
    await user.click(screen.getByRole("button", { name: "Next rejected page" }));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(3);

    const { input } = await upload(user, "second.csv");
    expect(input).toHaveFocus();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
    expect(new Set(vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url))).toHaveProperty("size", 3);
    expect(screen.queryByRole("heading", { name: "Dry-run results" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Northstar machine-import/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    await screen.findByRole("heading", { name: "Dry-run results" });
    expect(screen.getByText("Page 1 of 2", { exact: true })).toBeInTheDocument();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(5);
    await user.click(screen.getByRole("button", { name: "Clear current run" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(5);
  });

  it("clears a prior file error when a replacement is selected", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "FILE_INVALID_UTF8", message: "The file could not be processed." } }), { status: 400 }));
    const user = userEvent.setup();
    render(<Workbench />);
    await upload(user, "bad.csv");
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("FILE_INVALID_UTF8");
    await upload(user, "replacement.csv");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("replacement.csv")).toBeInTheDocument();
  });

  it("aborts and invalidates a pending rerun on unmount without double-revoking prior URLs", async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    const view = render(<Workbench />);
    await upload(user);
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    await screen.findByRole("heading", { name: "Dry-run results" });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    const signal = (vi.mocked(fetch).mock.calls[1]?.[1] as RequestInit).signal as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);

    pending.resolve(response());
    await pending.promise;
    await Promise.resolve();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: "accepted only", acceptedRows: 1, rejectedRows: 0, created: 2 },
    { name: "rejected only", acceptedRows: 0, rejectedRows: 1, created: 2 },
    { name: "mixed", acceptedRows: 1, rejectedRows: 1, created: 3 },
  ])("creates only eligible object URLs for $name success", async ({ acceptedRows, rejectedRows, created }) => {
    const next = {
      ...payload,
      result: {
        ...payload.result,
        sourceRows: acceptedRows + rejectedRows,
        acceptedRows,
        rejectedRows,
        accepted: acceptedRows ? accepted.slice(0, acceptedRows) : [],
        rejected: rejectedRows ? rejected.slice(0, rejectedRows) : [],
      },
    };
    vi.mocked(fetch).mockResolvedValueOnce(response(next));
    const user = userEvent.setup();
    render(<Workbench />);
    await upload(user);
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    await screen.findByRole("heading", { name: "Dry-run results" });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(created);
  });

  it("keeps accepted and rejected pagination independent at the 25-row boundary", async () => {
    const next = {
      ...payload,
      result: { ...payload.result, sourceRows: 52, acceptedRows: 26, rejectedRows: 26, accepted, rejected },
    };
    vi.mocked(fetch).mockResolvedValueOnce(response(next));
    const user = userEvent.setup();
    render(<Workbench />);
    await upload(user);
    await user.click(screen.getByRole("button", { name: "Process CSV" }));
    const acceptedTable = await screen.findByRole("table", { name: "Accepted records preview" });
    const rejectedTable = screen.getByRole("table", { name: "Rejected records preview" });
    expect(within(acceptedTable).getAllByRole("row")).toHaveLength(26);
    expect(within(rejectedTable).getAllByRole("row")).toHaveLength(26);

    await user.click(screen.getByRole("button", { name: "Next accepted page" }));
    expect(within(acceptedTable).getByText("SYN-26")).toBeInTheDocument();
    expect(within(rejectedTable).getByText("REJ-1")).toBeInTheDocument();
    expect(within(rejectedTable).queryByText("REJ-26")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next rejected page" }));
    expect(within(rejectedTable).getByText("REJ-26")).toBeInTheDocument();
    expect(within(acceptedTable).getByText("SYN-26")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous accepted page" }));
    expect(within(acceptedTable).getByText("SYN-1")).toBeInTheDocument();
    expect(within(rejectedTable).getByText("REJ-26")).toBeInTheDocument();
  });
});
