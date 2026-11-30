// src/lib/orders/batch.selfcheck.ts — ord-dash-03
// Self-check for the batch packing-slip row model (batch.ts). No DB, no network.
// Run with: npx tsx --tsconfig tsconfig.json src/lib/orders/batch.selfcheck.ts  (from cutting-pilot/).
import type { OrderLineItem } from "@/components/orders/OrderEntryForm";
import type { PackingSlipPrefill } from "../packingSlip";
import { LINE_REQUIRED_MESSAGE } from "../processes";
import {
  MAX_BATCH_FILES, MAX_FILE_BYTES, MISSED_ZONES_TEXT, STATUS_LABEL, batchDuplicateInvoices, bulkLineState, createOutcome,
  fileRejection, invoicesToCheck, isIncludable, isReady, issueContext, newRow, pendingCount, rowDraftFields, rowIssues,
  rowStatus, rowsToCreate, slipFacts, summaryText, toggleLineForSelected, withIncludeDefaults, withInputs,
  type BatchRow, type ExistingInvoice, type Outcome,
} from "./batch";
import { buildOrderPayload } from "./orderPayload";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}, expected ${e}`);
}

const LINE = (p: Partial<OrderLineItem> = {}): OrderLineItem =>
  ({ part_number: "", description: "Block 1.0#", quantity: "10", dimensions: '2" x 48" x 96"', density: "1.0 RC", ...p });
const PREFILL = (p: Partial<PackingSlipPrefill> = {}): PackingSlipPrefill => ({
  customer: "Acme", invoice_number: "5001", ship_to_company: "Acme", ship_to_street: "1 Main St", ship_to_city: "Sanford",
  ship_to_state: "FL", ship_to_zip: "32771", ship_date: "2026-11-23", line_items: [LINE()], offload_zones_enabled: false,
  offload_warnings: [], zone_ordinal_seen: false, ...p,
});
function parsed(id: string, p: Partial<PackingSlipPrefill> = {}, extra: Partial<BatchRow<null>> = {}): BatchRow<null> {
  const prefill = PREFILL(p);
  return { ...newRow(id, null, `${id}.pdf`), parse: "ok", prefill, lines: prefill.line_items ?? [], ...extra };
}
const NO_EXISTING = new Map<string, ExistingInvoice>();
const codes = (r: BatchRow<null>, rows: BatchRow<null>[] = [r], ex = NO_EXISTING) => {
  const iss = rowIssues(r, issueContext(rows, ex));
  return { blocking: iss.blocking.map((i) => i.code), warnings: iss.warnings.map((i) => i.code) };
};
const statusOf = (r: BatchRow<null>, rows: BatchRow<null>[] = [r], ex = NO_EXISTING) => rowStatus(r, rowIssues(r, issueContext(rows, ex)));
const ML = ["Main Line"];

// ── File rejection ──────────────────────────────────────────────────────────────────────────────
eq("pdf ok", fileRejection({ name: "INV_4404.pdf", type: "application/pdf", size: 1000 }, 0), null);
eq("pdf by MIME, odd name", fileRejection({ name: "slip", type: "application/pdf", size: 1 }, 0), null);
check("non-PDF rejected", /not a PDF/.test(fileRejection({ name: "notes.txt", type: "text/plain", size: 10 }, 0) ?? ""));
check("> 10 MB rejected", /10 MB/.test(fileRejection({ name: "big.pdf", type: "application/pdf", size: MAX_FILE_BYTES + 1 }, 0) ?? ""));
eq("exactly 10 MB ok", fileRejection({ name: "ok.pdf", size: MAX_FILE_BYTES }, 0), null);
check("26th file rejected", /batch is full/.test(fileRejection({ name: "x.pdf", size: 1 }, MAX_BATCH_FILES) ?? ""));
eq("25th file ok", fileRejection({ name: "x.pdf", size: 1 }, MAX_BATCH_FILES - 1), null);

// ── Issues ──────────────────────────────────────────────────────────────────────────────────────
const reading = { ...newRow("r", null, "r.pdf"), parse: "reading" as const };
eq("reading row: no issues, status reading", [codes(reading), statusOf(reading)], [{ blocking: [], warnings: [] }, "reading"]);
const broken: BatchRow<null> = { ...newRow("b", null, "broken.pdf"), parse: "failed", parseError: "Couldn't read this slip." };
eq("parse failed → only parse_failed, Needs fix", [codes(broken), statusOf(broken)], [{ blocking: ["parse_failed"], warnings: [] }, "needs_fix"]);
eq("clean slip, no line → pick_line only", codes(parsed("a")), { blocking: ["pick_line"], warnings: [] });
eq("clean slip, ML → nothing", codes(parsed("a", {}, { processes: ML })), { blocking: [], warnings: [] });
eq("no customer", codes(parsed("a", { customer: "  " }, { processes: ML })).blocking, ["no_customer"]);
eq("blank dims", codes(parsed("a", { line_items: [LINE(), LINE({ dimensions: "" })] }, { processes: ML })).blocking, ["blank_dims"]);
eq("blank dims text = missingDimsMessage", rowIssues(parsed("a", { line_items: [LINE(), LINE({ dimensions: " " })] }), issueContext([], NO_EXISTING)).blocking[0].text,
  "Line 2 has no dimensions. Add dimensions or remove the line before saving.");
eq("density conflict", codes(parsed("a", { line_items: [LINE({ density_conflict: { category_density: 1, description_density: 1.5 } })] }, { processes: ML })).blocking, ["density_conflict"]);
const EX = new Map<string, ExistingInvoice>([["5001", { invoice_number: "5001", job_id: "job-9", customer: "Acme", archived: true }]]);
const dupEx = parsed("a", {}, { processes: ML });
eq("existing invoice → duplicate_existing, Duplicate", [codes(dupEx, [dupEx], EX).blocking, statusOf(dupEx, [dupEx], EX)], [["duplicate_existing"], "duplicate"]);
check("existing invoice text carries customer + archived", /already exists \(Acme\), archived/.test(rowIssues(dupEx, issueContext([dupEx], EX)).blocking[0].text));
eq("existing invoice issue carries the job id", rowIssues(dupEx, issueContext([dupEx], EX)).blocking[0].jobId, "job-9");
const twinA = parsed("a", {}, { processes: ML });
const twinB = parsed("b", {}, { processes: ML });
eq("same invoice twice → both rows flagged", [codes(twinA, [twinA, twinB]).blocking, codes(twinB, [twinA, twinB]).blocking], [["duplicate_batch"], ["duplicate_batch"]]);
eq("batch dup ignores created + unparsed rows", Array.from(batchDuplicateInvoices([twinA, { ...twinB, outcome: { kind: "created", jobId: "j" } }, { ...reading, prefill: PREFILL() }])), []);
eq("blank invoice never a dup", Array.from(batchDuplicateInvoices([parsed("a", { invoice_number: "" }), parsed("b", { invoice_number: " " })])), []);
const createdRow = parsed("a", {}, { processes: ML, outcome: { kind: "created", jobId: "job-new" } });
eq("created row is not flagged by the re-check finding its own job", codes(createdRow, [createdRow], new Map([["5001", { invoice_number: "5001", job_id: "job-new", customer: "Acme", archived: false }]])).blocking, []);

// Warnings
const checksum = parsed("a", { offload_warnings: [{ type: "checksum_mismatch", zone_label: "BLDG E", expected_bdft: 5611, computed_bdft: 5612 }] }, { processes: ML });
eq("checksum warning, form wording w/o glyph", rowIssues(checksum, issueContext([], NO_EXISTING)).warnings[0].text, "BLDG E: BDFT mismatch — slip states 5611, pieces total 5612");
const ordinal = parsed("a", { offload_warnings: [{ type: "missing_ordinal", zone_label: "LOW ROOF" }] }, { processes: ML });
eq("missing-ordinal warning wording", rowIssues(ordinal, issueContext([], NO_EXISTING)).warnings[0].text, "\"LOW ROOF\" has no stated delivery order — confirm sequence manually");
eq("ordinal seen, no zones → missed_zones", codes(parsed("a", { zone_ordinal_seen: true, offload_zones_enabled: false }, { processes: ML })).warnings, ["missed_zones"]);
eq("ordinal seen, zones found → no missed_zones", codes(parsed("a", { zone_ordinal_seen: true, offload_zones_enabled: true }, { processes: ML })).warnings, []);
eq("label wording only (ordinal not seen) → no missed_zones", codes(parsed("a", { zone_ordinal_seen: false }, { processes: ML })).warnings, []);
eq("missed-zones text", rowIssues(parsed("a", { zone_ordinal_seen: true }), issueContext([], NO_EXISTING)).warnings[0].text, MISSED_ZONES_TEXT);
eq("no ship date → warning only", codes(parsed("a", { ship_date: undefined }, { processes: ML })), { blocking: [], warnings: ["no_ship_date"] });
const warnOnly = parsed("a", { ship_date: undefined, zone_ordinal_seen: true }, { processes: ML });
eq("warnings never block: ready", [isReady(warnOnly, rowIssues(warnOnly, issueContext([warnOnly], NO_EXISTING))), statusOf(warnOnly)], [true, "ready"]);

// ── Ready / includable / status ─────────────────────────────────────────────────────────────────
const ctx1 = (rows: BatchRow<null>[]) => issueContext(rows, NO_EXISTING);
const noLine = parsed("a");
eq("no line: includable, not ready, chip 'Pick a line'", [isIncludable(noLine, rowIssues(noLine, ctx1([noLine]))), isReady(noLine, rowIssues(noLine, ctx1([noLine]))), statusOf(noLine), STATUS_LABEL.pick_line], [true, false, "pick_line", "Pick a line"]);
const blueOnly = parsed("a", {}, { processes: ["Blue Line"] });
eq("BL alone is a line", statusOf(blueOnly), "ready");
const ccOnly = parsed("a", {}, { processes: ["Cross Cutter", "Laminate"] });
eq("CC + Laminate is not a line", statusOf(ccOnly), "pick_line");
const noCust = parsed("a", { customer: "" });
eq("needs fix + no line: chip Needs fix, not includable", [statusOf(noCust), isIncludable(noCust, rowIssues(noCust, ctx1([noCust])))], ["needs_fix", false]);

// ── Include defaults ────────────────────────────────────────────────────────────────────────────
let rows: BatchRow<null>[] = [parsed("a"), parsed("b", { invoice_number: "5002", customer: "" }), { ...reading, id: "c" }, parsed("d", { invoice_number: "5004" }, { processes: ML })];
rows = withIncludeDefaults(rows, ctx1(rows));
eq("defaults: pick-line + ready rows checked; needs-fix + reading not", rows.map((r) => r.include), [true, false, false, true]);
eq("defaults: idempotent (same array)", withIncludeDefaults(rows, ctx1(rows)) === rows, true);
rows = rows.map((r) => (r.id === "d" ? { ...r, include: false, includeTouched: true } : r));
rows = withIncludeDefaults(rows, ctx1(rows));
eq("untick sticks", rows.find((r) => r.id === "d")!.include, false);
rows = rows.map((r) => (r.id === "c" ? { ...parsed("c", { invoice_number: "5003" }), include: false } : r));
rows = withIncludeDefaults(rows, ctx1(rows));
eq("a row that finishes parsing clean is checked once it becomes includable", rows.find((r) => r.id === "c")!.include, true);
rows = rows.map((r) => (r.id === "a" ? { ...r, outcome: { kind: "created", jobId: "j" } as Outcome } : r));
rows = withIncludeDefaults(rows, ctx1(rows));
eq("created rows unchecked (not checkable)", rows.find((r) => r.id === "a")!.include, false);

// ── Bulk line + create count ────────────────────────────────────────────────────────────────────
let bulk: BatchRow<null>[] = [parsed("a", { invoice_number: "1" }), parsed("b", { invoice_number: "2" }), parsed("c", { invoice_number: "3" }), parsed("x", { invoice_number: "4", customer: "" })];
bulk = withIncludeDefaults(bulk, ctx1(bulk));
bulk = bulk.map((r) => (r.id === "c" ? { ...r, include: false, includeTouched: true } : r));
eq("before bulk: Create 0", rowsToCreate(bulk, ctx1(bulk)).length, 0);
eq("bulk state none", bulkLineState(bulk, "Main Line"), "none");
bulk = toggleLineForSelected(bulk, "Main Line");
eq("Set ML for selected: only checked rows get it", bulk.map((r) => r.processes), [ML, ML, [], []]);
eq("after bulk: ready + checked → Create 2", rowsToCreate(bulk, ctx1(bulk)).map((r) => r.id), ["a", "b"]);
eq("bulk state all", bulkLineState(bulk, "Main Line"), "all");
bulk = toggleLineForSelected(bulk, "Blue Line");
eq("lines kept in PROCESSES order", bulk[0].processes, ["Main Line", "Blue Line"]);
bulk = toggleLineForSelected(bulk, "Main Line");
eq("second toggle removes ML from all selected", bulk.map((r) => r.processes), [["Blue Line"], ["Blue Line"], [], []]);
bulk = bulk.map((r) => (r.id === "a" ? { ...r, processes: ["Blue Line", "Main Line"] } : r));
eq("mixed → some", bulkLineState(bulk, "Main Line"), "some");
eq("toggle from 'some' adds", toggleLineForSelected(bulk, "Main Line").slice(0, 2).map((r) => r.processes), [["Main Line", "Blue Line"], ["Main Line", "Blue Line"]]);
const fixed = withInputs({ ...parsed("a"), outcome: { kind: "needs_fix", error: "x" } }, { processes: ML });
eq("changing inputs clears a needs-fix result", fixed.outcome, null);
const review = withInputs({ ...parsed("a"), outcome: { kind: "address_review", entered: {}, standardized: {} } }, { carrier: "R+L" });
eq("changing inputs keeps address review", review.outcome?.kind, "address_review");

// ── Status transitions + create mapping ─────────────────────────────────────────────────────────
const base = parsed("a", {}, { processes: ML });
const st = (o: Outcome) => statusOf({ ...base, outcome: o });
eq("transitions", [st({ kind: "creating" }), st({ kind: "created", jobId: "j" }), st({ kind: "address_review", entered: {}, standardized: {} }),
  st({ kind: "duplicate", jobId: "j", error: "" }), st({ kind: "needs_fix", error: "" }), st({ kind: "failed", error: "" })],
  ["creating", "created", "address_review", "duplicate", "needs_fix", "failed"]);
eq("failed row stays includable (retry)", isIncludable({ ...base, outcome: { kind: "failed", error: "x" } }, rowIssues(base, ctx1([base]))), true);
eq("creating / created / review not includable", (["creating", "created", "address_review"] as const).map((k) =>
  isIncludable({ ...base, outcome: k === "created" ? { kind: k, jobId: "j" } : k === "creating" ? { kind: k } : { kind: k, entered: {}, standardized: {} } }, rowIssues(base, ctx1([base])))), [false, false, false]);
eq("201 → created", createOutcome(201, { ok: true, id: "job-1" }), { kind: "created", jobId: "job-1" });
eq("409 → duplicate w/ job", createOutcome(409, { ok: false, code: "duplicate_invoice", error: "A job with invoice # 5001 already exists.", job_id: "job-9" }),
  { kind: "duplicate", jobId: "job-9", error: "A job with invoice # 5001 already exists." });
eq("400 line_missing_dims → needs fix w/ server text", createOutcome(400, { ok: false, code: "line_missing_dims", error: "Line 2 has no dimensions." }), { kind: "needs_fix", error: "Line 2 has no dimensions." });
eq("400 line_required → needs fix", createOutcome(400, { ok: false, code: "line_required", error: "x" }), { kind: "needs_fix", error: LINE_REQUIRED_MESSAGE });
eq("500 → failed w/ detail", createOutcome(500, { ok: false, error: "Server error.", detail: "D1 down" }), { kind: "failed", error: "Server error. (D1 down)" });
eq("network/no body → failed", createOutcome(0, null), { kind: "failed", error: "Couldn't create the order (HTTP 0)." });

// ── Summary / pending / invoices ────────────────────────────────────────────────────────────────
const outs: Outcome[] = [
  ...Array.from({ length: 7 }, (_, i) => ({ kind: "created", jobId: `j${i}` }) as Outcome),
  { kind: "address_review", entered: {}, standardized: {} },
  { kind: "duplicate", jobId: null, error: "" },
];
eq("summary", summaryText(outs), "7 created · 1 needs address review · 1 duplicate");
eq("summary plural + fix + failed", summaryText([{ kind: "duplicate", jobId: null, error: "" }, { kind: "duplicate", jobId: null, error: "" }, { kind: "needs_fix", error: "" }, { kind: "failed", error: "" }]),
  "2 duplicates · 1 needs fix · 1 failed");
eq("summary empty", summaryText([]), "Nothing was created.");
eq("pending excludes created", pendingCount([base, { ...base, outcome: { kind: "created", jobId: "j" } }, broken]), 2);
eq("invoices to check: parsed, distinct, not created", invoicesToCheck([twinA, twinB, parsed("z", { invoice_number: " 77 " }), broken, createdRow]), ["5001", "77"]);

// ── Facts ───────────────────────────────────────────────────────────────────────────────────────
const zonedLines = [LINE({ zone_label: "AMBULANCE CANOPY", offload_seq: 1 }), LINE({ zone_label: "AMBULANCE CANOPY", offload_seq: 1 }), LINE({ zone_label: "BLDG E - LOW ROOF", offload_seq: 2 }), LINE({ description: "  ", part_number: "" })];
eq("facts: zoned", slipFacts(parsed("a", { offload_zones_enabled: true, line_items: zonedLines })),
  { invoice: "5001", customer: "Acme", shipDay: "Mon 11/23", lineCount: 3, totalBdft: 2560, zones: "2 zones: AMBULANCE CANOPY, BLDG E - LOW ROOF" });
eq("facts: no date, unzoned", [slipFacts(parsed("a", { ship_date: undefined })).shipDay, slipFacts(parsed("a")).zones], ["No date", null]);

// ── rowDraftFields → the form's payload ─────────────────────────────────────────────────────────
const slipRow = parsed("a", { po_number: "PO-1", contact_name: "Jo", offload_zones_enabled: true, line_items: zonedLines.slice(0, 3) },
  { processes: ["Main Line", "Laminate"], carrier: "R+L", customerPickup: true });
const pl = buildOrderPayload(rowDraftFields(slipRow, "QUJD"));
eq("payload from a batch row", {
  processes: pl.processes, load_count: pl.load_count, carrier: pl.carrier, customer_pickup: pl.customer_pickup, source: pl.source,
  slip: [pl.packing_slip_filename, pl.packing_slip_invoice], zones: pl.offload_zones_enabled, delivery: pl.delivery_time, lines: pl.line_items.length,
}, {
  processes: [{ name: "Main Line", completed: false }, { name: "Laminate", completed: false }], load_count: 1, carrier: "R+L", customer_pickup: true,
  source: "packing_slip", slip: ["a.pdf", "5001"], zones: true, delivery: "", lines: 3,
});
const noLines = parsed("a", { line_items: undefined, offload_zones_enabled: true }, { processes: ML, lines: [] });
const pl2 = buildOrderPayload(rowDraftFields(noLines, ""));
eq("slip with no lines: form keeps its blank row (filtered) and zones off", [pl2.line_items, pl2.offload_zones_enabled, pl2.total_bdft, pl2.source], [[], false, 0, "manual"]);

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `\n   ${r.detail}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
