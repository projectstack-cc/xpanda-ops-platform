// src/lib/orders/batch.ts — ord-dash-03
// Pure row-state logic for the desk's batch packing-slip upload (/v2/orders → "Upload slips").
// No React, no fetch: the hook (components/orders/desk/useBatchSlips.ts) owns I/O and calls these.
// Row model:
//   - BLOCKING issues (parse failed, no customer, blank dims, density conflict, duplicate invoice)
//     make a row "Needs fix" / "Duplicate" and it can't be included.
//   - "Pick a line" (no Main Line / Blue Line) is blocking for CREATE but not a fix: the row stays
//     includable (default-checked) so "Set line for all selected" can act on it, and its chip reads
//     "Pick a line", not "Needs fix".
//   - WARNINGS (offload checksum / missing ordinal, possible missed zones, no ship date) never block.
//   - ready = parsed + no blocking issue + ML or BL picked. "Create N" = checked AND ready.
//   - include defaults: a row is checked the first time it becomes includable; once Steve unticks
//     it (includeTouched) his choice sticks. Non-includable rows are always unchecked.
import type { OrderLineItem } from "@/components/orders/OrderEntryForm";
import type { OffloadWarning, PackingSlipPrefill } from "../packingSlip";
import { computeTotalBdft } from "../bdft";
import { translate } from "../i18n";
import { missingDimsMessage } from "../orderLineDims";
import { LINE_REQUIRED_MESSAGE, PROCESSES, hasProductionLine } from "../processes";
import { deskShipDay } from "./deskLabels";
import type { OrderDraftFields } from "./orderPayload";
import type { AddressLike } from "./shipTo";

export const MAX_BATCH_FILES = 25;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export type ParseState = "pending" | "reading" | "ok" | "failed";

export type Outcome =
  | { kind: "creating" }
  | { kind: "created"; jobId: string }
  | { kind: "duplicate"; jobId: string | null; error: string }
  | { kind: "address_review"; entered: AddressLike; standardized: AddressLike }
  | { kind: "needs_fix"; error: string }
  | { kind: "failed"; error: string };

export interface BatchRow<F = unknown> {
  id: string;
  file: F;
  filename: string;
  parse: ParseState;
  parseError?: string;
  prefill?: PackingSlipPrefill;
  /** Slip lines after prepareSlipLines (part match, HB dims, zoned-first). [] when the slip had none. */
  lines: OrderLineItem[];
  /** Row inputs. */
  processes: string[];
  carrier: string;
  customerPickup: boolean;
  include: boolean;
  includeTouched: boolean;
  outcome: Outcome | null;
}

export interface ExistingInvoice {
  invoice_number: string;
  job_id: string;
  customer: string | null;
  archived: boolean;
}

export type IssueCode =
  | "parse_failed"
  | "no_customer"
  | "blank_dims"
  | "density_conflict"
  | "duplicate_existing"
  | "duplicate_batch"
  | "pick_line"
  | "offload_warning"
  | "missed_zones"
  | "no_ship_date";

export interface Issue {
  code: IssueCode;
  text: string;
  /** duplicate_existing: the job that already has this invoice #. */
  jobId?: string;
}

export interface RowIssues {
  blocking: Issue[];
  warnings: Issue[];
}

export interface IssueContext {
  existing: ReadonlyMap<string, ExistingInvoice>;
  batchDups: ReadonlySet<string>;
}

export type StatusKey =
  | "reading"
  | "ready"
  | "pick_line"
  | "needs_fix"
  | "duplicate"
  | "creating"
  | "created"
  | "address_review"
  | "failed";

export const STATUS_LABEL: Record<StatusKey, string> = {
  reading: "Reading…",
  ready: "Ready",
  pick_line: "Pick a line",
  needs_fix: "Needs fix",
  duplicate: "Duplicate",
  creating: "Creating…",
  created: "Created",
  address_review: "Needs address review",
  failed: "Failed",
};

// ── Files ────────────────────────────────────────────────────────────────────────────────────────

/** Why a dropped file can't join the batch, or null. `inBatch` = rows already listed. */
export function fileRejection(f: { name: string; type?: string; size: number }, inBatch: number): string | null {
  const isPdf = /\.pdf$/i.test(f.name) || f.type === "application/pdf";
  if (!isPdf) return `${f.name}: not a PDF.`;
  if (f.size > MAX_FILE_BYTES) return `${f.name}: larger than 10 MB.`;
  if (inBatch >= MAX_BATCH_FILES) return `${f.name}: the batch is full (${MAX_BATCH_FILES} slips max).`;
  return null;
}

export function newRow<F>(id: string, file: F, filename: string): BatchRow<F> {
  return {
    id, file, filename, parse: "pending", lines: [],
    processes: [], carrier: "", customerPickup: false,
    include: false, includeTouched: false, outcome: null,
  };
}

// ── Issues / status ──────────────────────────────────────────────────────────────────────────────

export function invoiceOf(row: BatchRow<unknown>): string {
  return (row.prefill?.invoice_number ?? "").trim();
}

const isCreated = (row: BatchRow<unknown>) => row.outcome?.kind === "created";

/** Invoice #s that appear on more than one parsed, not-yet-created row (every such row is flagged). */
export function batchDuplicateInvoices(rows: ReadonlyArray<BatchRow<unknown>>): Set<string> {
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (r.parse !== "ok" || isCreated(r)) continue;
    const inv = invoiceOf(r);
    if (inv) seen.set(inv, (seen.get(inv) ?? 0) + 1);
  }
  return new Set(Array.from(seen).filter(([, n]) => n > 1).map(([inv]) => inv));
}

function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** The form's offload-warning wording (en catalog), without its "⚠ " glyph — the UI draws an icon. */
export function offloadWarningText(w: OffloadWarning): string {
  const s = w.type === "checksum_mismatch"
    ? fill(translate("en", "orders.offloadChecksumWarning"), { label: w.zone_label || "", expected: w.expected_bdft, computed: w.computed_bdft })
    : fill(translate("en", "orders.offloadMissingOrdinalWarning"), { label: w.zone_label || "" });
  return s.replace(/^⚠\s*/, "");
}

export const MISSED_ZONES_TEXT =
  "Possible missed zones — the slip has OFFLOAD / DELIVER order wording but no zones were found. Check it in Fix.";

export function rowIssues(row: BatchRow<unknown>, ctx: IssueContext): RowIssues {
  const blocking: Issue[] = [];
  const warnings: Issue[] = [];
  if (row.parse === "failed") {
    blocking.push({ code: "parse_failed", text: row.parseError || "Couldn't read this slip." });
    return { blocking, warnings };
  }
  if (row.parse !== "ok") return { blocking, warnings };
  const p = row.prefill ?? {};

  if (!(p.customer ?? "").trim()) blocking.push({ code: "no_customer", text: "No customer on the slip." });
  const dims = missingDimsMessage(row.lines);
  if (dims) blocking.push({ code: "blank_dims", text: dims });
  const conflicts = row.lines.map((li, i) => (li.density_conflict ? i + 1 : 0)).filter(Boolean);
  if (conflicts.length) {
    blocking.push({
      code: "density_conflict",
      text: `Density conflict on line${conflicts.length > 1 ? "s" : ""} ${conflicts.join(", ")} — resolve it in Fix.`,
    });
  }
  const inv = invoiceOf(row);
  if (inv && !isCreated(row)) {
    const ex = ctx.existing.get(inv);
    if (ex) {
      blocking.push({
        code: "duplicate_existing",
        text: `Invoice # ${inv} already exists${ex.customer ? ` (${ex.customer})` : ""}${ex.archived ? ", archived" : ""}.`,
        jobId: ex.job_id,
      });
    }
    if (ctx.batchDups.has(inv)) blocking.push({ code: "duplicate_batch", text: `Invoice # ${inv} is in this batch more than once.` });
  }
  if (!hasProductionLine(row.processes)) blocking.push({ code: "pick_line", text: "Pick a line" });

  for (const w of p.offload_warnings ?? []) warnings.push({ code: "offload_warning", text: offloadWarningText(w) });
  if (p.zone_ordinal_seen && !p.offload_zones_enabled) warnings.push({ code: "missed_zones", text: MISSED_ZONES_TEXT });
  if (!p.ship_date) warnings.push({ code: "no_ship_date", text: "No ship date on the slip." });
  return { blocking, warnings };
}

const fixBlocking = (issues: RowIssues) => issues.blocking.filter((i) => i.code !== "pick_line");

/** Can carry a ✓: parsed, nothing to fix (a missing line is OK here), and not finished / in flight. */
export function isIncludable(row: BatchRow<unknown>, issues: RowIssues): boolean {
  if (row.parse !== "ok") return false;
  if (fixBlocking(issues).length) return false;
  return row.outcome == null || row.outcome.kind === "failed";
}

/** Createable now: includable AND Main Line or Blue Line picked. */
export function isReady(row: BatchRow<unknown>, issues: RowIssues): boolean {
  return isIncludable(row, issues) && !issues.blocking.some((i) => i.code === "pick_line");
}

export function rowStatus(row: BatchRow<unknown>, issues: RowIssues): StatusKey {
  if (row.parse === "pending" || row.parse === "reading") return "reading";
  const o = row.outcome;
  if (o) {
    if (o.kind === "creating") return "creating";
    if (o.kind === "created") return "created";
    if (o.kind === "address_review") return "address_review";
    if (o.kind === "duplicate") return "duplicate";
    if (o.kind === "needs_fix") return "needs_fix";
    // failed: shown until the row is retried or changed
    return "failed";
  }
  if (issues.blocking.some((i) => i.code === "duplicate_existing" || i.code === "duplicate_batch")) return "duplicate";
  if (fixBlocking(issues).length) return "needs_fix";
  if (issues.blocking.length) return "pick_line";
  return "ready";
}

/** Applies the include rule (see header). Returns the same array when nothing changed. */
export function withIncludeDefaults<F>(rows: BatchRow<F>[], ctx: IssueContext): BatchRow<F>[] {
  let changed = false;
  const next = rows.map((r) => {
    const can = isIncludable(r, rowIssues(r, ctx));
    const want = can ? (r.includeTouched ? r.include : true) : false;
    if (want === r.include) return r;
    changed = true;
    return { ...r, include: want };
  });
  return changed ? next : rows;
}

export function issueContext(rows: ReadonlyArray<BatchRow<unknown>>, existing: ReadonlyMap<string, ExistingInvoice>): IssueContext {
  return { existing, batchDups: batchDuplicateInvoices(rows) };
}

/** Rows "Create N" would post: checked AND ready. */
export function rowsToCreate<F>(rows: BatchRow<F>[], ctx: IssueContext): BatchRow<F>[] {
  return rows.filter((r) => r.include && isReady(r, rowIssues(r, ctx)));
}

/** Rows that would be lost on close (anything not Created). */
export function pendingCount(rows: ReadonlyArray<BatchRow<unknown>>): number {
  return rows.filter((r) => !isCreated(r)).length;
}

/** Distinct invoice #s worth pre-checking (parsed, not created). */
export function invoicesToCheck(rows: ReadonlyArray<BatchRow<unknown>>): string[] {
  return Array.from(new Set(rows.filter((r) => r.parse === "ok" && !isCreated(r)).map(invoiceOf).filter(Boolean)));
}

// ── Row inputs ───────────────────────────────────────────────────────────────────────────────────

/** A row's inputs changed: drop a stale needs-fix / failed result so the row is re-evaluated. */
export function withInputs<F>(row: BatchRow<F>, patch: Partial<Pick<BatchRow<F>, "processes" | "carrier" | "customerPickup">>): BatchRow<F> {
  const keepOutcome = row.outcome && row.outcome.kind !== "needs_fix" && row.outcome.kind !== "failed";
  return { ...row, ...patch, outcome: keepOutcome ? row.outcome : null };
}

const LINE_ORDER = PROCESSES.map((p) => p.name as string);
const editable = (r: BatchRow<unknown>) => r.parse === "ok" && r.outcome?.kind !== "created" && r.outcome?.kind !== "creating";

/** "all" when every checked editable row has `line`, "none" when none do, else "some". */
export function bulkLineState(rows: ReadonlyArray<BatchRow<unknown>>, line: string): "all" | "some" | "none" {
  const sel = rows.filter((r) => r.include && editable(r));
  const n = sel.filter((r) => r.processes.includes(line)).length;
  if (!sel.length || n === 0) return "none";
  return n === sel.length ? "all" : "some";
}

/** Bulk bar: toggles `line` on every checked row — removes it if all of them have it, else adds it. */
export function toggleLineForSelected<F>(rows: BatchRow<F>[], line: string): BatchRow<F>[] {
  const remove = bulkLineState(rows, line) === "all";
  return rows.map((r) => {
    if (!r.include || !editable(r)) return r;
    const set = new Set(r.processes);
    if (remove) set.delete(line);
    else set.add(line);
    return withInputs(r, { processes: LINE_ORDER.filter((n) => set.has(n)) });
  });
}

// ── Display facts ────────────────────────────────────────────────────────────────────────────────

export interface SlipFacts {
  invoice: string;
  customer: string;
  shipDay: string;
  lineCount: number;
  totalBdft: number;
  /** "2 zones: BLDG E - LOW ROOF, AMBULANCE CANOPY" or null when unzoned. */
  zones: string | null;
}

export function slipFacts(row: BatchRow<unknown>): SlipFacts {
  const p = row.prefill ?? {};
  const real = row.lines.filter((li) => li.part_number.trim() || li.description.trim());
  const labels: string[] = [];
  if (p.offload_zones_enabled) {
    for (const li of row.lines) if (li.zone_label && !labels.includes(li.zone_label)) labels.push(li.zone_label);
  }
  return {
    invoice: invoiceOf(row),
    customer: (p.customer ?? "").trim(),
    shipDay: deskShipDay(p.ship_date),
    lineCount: real.length,
    totalBdft: computeTotalBdft(row.lines),
    zones: labels.length ? `${labels.length} zone${labels.length === 1 ? "" : "s"}: ${labels.join(", ")}` : null,
  };
}

// ── Create ───────────────────────────────────────────────────────────────────────────────────────

const EMPTY_LINE: OrderLineItem = { part_number: "", description: "", quantity: "", dimensions: "", density: "" };

/**
 * The fields the single-order form would hold after this slip was dropped on a fresh form and the
 * row's carrier / pickup / lines were set — fed to buildOrderPayload so batch posts exactly what the
 * form would. Mirrors handleSlipFile: only truthy slip values overwrite the "" defaults; zones and
 * lines only when the slip had lines.
 */
export function rowDraftFields(row: BatchRow<unknown>, packingSlipBase64: string): OrderDraftFields {
  const p = row.prefill ?? {};
  const hasLines = !!(p.line_items && p.line_items.length);
  const procs = new Set(row.processes);
  return {
    customer: p.customer || "",
    poNumber: p.po_number || "",
    invoiceNumber: p.invoice_number || "",
    shipToCompany: p.ship_to_company || "",
    shipToAttention: p.ship_to_attention || "",
    shipToStreet: p.ship_to_street || "",
    shipToCity: p.ship_to_city || "",
    shipToState: p.ship_to_state || "",
    shipToZip: p.ship_to_zip || "",
    customerPickup: row.customerPickup,
    carrier: row.carrier,
    shipDate: p.ship_date || "",
    deliveryTime: "",
    loadTimesSummary: "",
    scrapPickup: "",
    contactName: p.contact_name || "",
    contactPhone: p.contact_phone || "",
    procCrossCutter: procs.has("Cross Cutter"),
    procHoleCutter: procs.has("Hole Cutter"),
    procMainLine: procs.has("Main Line"),
    procBlueLine: procs.has("Blue Line"),
    procLaminate: procs.has("Laminate"),
    loadCount: "1",
    lineItems: hasLines ? row.lines : [{ ...EMPTY_LINE }],
    cuttingInstructions: "",
    packingInstructions: "",
    notes: "",
    packingSlipFilename: row.filename,
    packingSlipBase64,
    offloadZonesEnabled: hasLines ? !!p.offload_zones_enabled : false,
  };
}

/** POST /v2/api/orders response → the row's outcome. */
export function createOutcome(status: number, body: any): Outcome {
  if (status === 201 && body?.ok && body.id) return { kind: "created", jobId: String(body.id) };
  if (status === 409) {
    return { kind: "duplicate", jobId: body?.job_id ? String(body.job_id) : null, error: body?.error || "This invoice # already exists." };
  }
  if (status === 400) {
    const error = body?.code === "line_required" ? LINE_REQUIRED_MESSAGE : body?.error || "The server rejected this order.";
    return { kind: "needs_fix", error };
  }
  return { kind: "failed", error: body?.error ? `${body.error}${body.detail ? ` (${body.detail})` : ""}` : `Couldn't create the order (HTTP ${status}).` };
}

/** "7 created · 1 needs address review · 1 duplicate". */
export function summaryText(outcomes: ReadonlyArray<Outcome>): string {
  const n = (k: Outcome["kind"]) => outcomes.filter((o) => o.kind === k).length;
  const parts: string[] = [];
  const add = (count: number, label: string) => { if (count) parts.push(`${count} ${label}`); };
  add(n("created"), "created");
  add(n("address_review"), "need" + (n("address_review") === 1 ? "s" : "") + " address review");
  add(n("duplicate"), n("duplicate") === 1 ? "duplicate" : "duplicates");
  add(n("needs_fix"), "need" + (n("needs_fix") === 1 ? "s" : "") + " fix");
  add(n("failed"), "failed");
  return parts.length ? parts.join(" · ") : "Nothing was created.";
}
