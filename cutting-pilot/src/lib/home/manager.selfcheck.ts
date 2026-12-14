// src/lib/home/manager.selfcheck.ts — home-02
// Self-check for the manager home's pure rules (manager.ts): ship status mapping, attention order + omission, line
// card states, the current shift, times. No DB, no network.
// Run with: npx tsx src/lib/home/manager.selfcheck.ts   (from cutting-pilot/). Exits 1 on any failure.
// Real UTC instants: 2026-12-09 is a Wednesday (EST, UTC−5); 2026-10-07 a Wednesday (EDT, UTC−4).
import {
  ATTENTION_ORDER, capRows, countRow, currentShift, etDays, lineState, liveLoadsIn, mergeAttention, minutesSince,
  orderChangeRows, riskWindowOpen, shipStatus, shipTime, type AlertJobRow, type AttentionRow,
} from "./manager";
import { deliveryIssueRows } from "./manager"; // trk-03

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}, expected ${e}`);
}
const at = (iso: string) => Date.parse(iso);

// ---------------------------------------------------------------- ship status (Carrier View vocabulary)
const st = (loadStatuses: (string | null)[], shipmentStatus: string | null = "in_production", marina = false) =>
  shipStatus({ marina, shipmentStatus, loadStatuses });
eq("no assignments → not_ready", st([null, null]), { status: "not_ready", loaded: 0 });
eq("awaiting on a bay → not_ready", st(["awaiting"]), { status: "not_ready", loaded: 0 });
eq("one loading → loading", st(["loading"]), { status: "loading", loaded: 0 });
eq("1 of 2 loaded → loading", st(["loaded", null]), { status: "loading", loaded: 1 });
eq("all loaded → ready", st(["loaded", "loaded"]), { status: "ready", loaded: 2 });
eq("loaded + in transit → ready", st(["loaded", "in_transit"]), { status: "ready", loaded: 2 });
eq("all departed → shipped", st(["in_transit", "delivered"]), { status: "shipped", loaded: 2 });
eq("shipment in_transit, no loads → shipped", st([null], "in_transit"), { status: "shipped", loaded: 1 });
eq("marina wins over dock state", st(["loading"], "loading", true), { status: "marina", loaded: 0 });
eq("marina, nothing on dock", st([null], "in_production", true), { status: "marina", loaded: 0 });
eq("empty scope → not_ready", st([]), { status: "not_ready", loaded: 0 });

// ---------------------------------------------------------------- times + live loads
eq("time 8:00AM", shipTime("Wed 8:00AM", "2026-12-09"), { label: "8:00 AM", minutes: 480 });
eq("time 1:30 pm", shipTime("1:30 pm & HRLY", "2026-12-09"), { label: "1:30 PM", minutes: 810 });
eq("time none", shipTime("Tyler pull", "2026-12-09"), null);
eq("time empty", shipTime("", "2026-12-09"), null);
eq("live none", liveLoadsIn(null, 3), 0);
eq("live all", liveLoadsIn([], 3), 3);
eq("live some", liveLoadsIn([2], 3), 1);

// ---------------------------------------------------------------- ET days + shift
eq("ET days late evening (already next day UTC)", etDays(at("2026-12-10T00:30Z")), { today: "2026-12-09", tomorrow: "2026-12-10" });
eq("ET days month end", etDays(at("2026-12-31T15:00Z")), { today: "2026-12-31", tomorrow: "2027-01-01" });
eq("shift 05:59 → null", currentShift(at("2026-12-09T10:59Z")), null);
eq("shift 06:00 → 1st", currentShift(at("2026-12-09T11:00Z")), "1st");
eq("shift 14:15 overlap → 1st", currentShift(at("2026-12-09T19:15Z")), "1st");
eq("shift 14:30 → 2nd", currentShift(at("2026-12-09T19:30Z")), "2nd");
eq("shift 22:29 → 2nd", currentShift(at("2026-12-10T03:29Z")), "2nd");
eq("shift 22:30 → null", currentShift(at("2026-12-10T03:30Z")), null);
eq("shift EDT 06:00 → 1st", currentShift(at("2026-10-07T10:00Z")), "1st");
eq("shift Saturday → null", currentShift(at("2026-12-12T15:00Z")), null);
eq("risk window 1st 12:29 → closed", riskWindowOpen(at("2026-12-09T17:29Z"), "1st"), false);
eq("risk window 1st 12:30 → open", riskWindowOpen(at("2026-12-09T17:30Z"), "1st"), true);
eq("risk window 1st 14:29 → open", riskWindowOpen(at("2026-12-09T19:29Z"), "1st"), true);
eq("risk window 2nd 14:30 → closed", riskWindowOpen(at("2026-12-09T19:30Z"), "2nd"), false);
eq("risk window 2nd 20:30 → open", riskWindowOpen(at("2026-12-10T01:30Z"), "2nd"), true);
eq("risk window no shift → closed", riskWindowOpen(at("2026-12-09T17:30Z"), null), false);
eq("risk window EDT 1st 12:30 → open", riskWindowOpen(at("2026-10-07T16:30Z"), "1st"), true);

// ---------------------------------------------------------------- attention: order + omission
const row = (kind: AttentionRow["kind"], label: string = kind): AttentionRow => ({ kind, label, detail: "", href: "/x" });
const merged = mergeAttention({
  bol_email: [row("bol_email")],
  shift_notes: [row("shift_notes")],
  order_change: [row("order_change", "a"), row("order_change", "b")],
  qb_review: [],
  to_enter: [row("to_enter")],
  no_eta: [row("no_eta")],
  shift_risk: [row("shift_risk")],
  delivery_issue: [row("delivery_issue", "d")],
});
eq("merge order", merged.map((r) => r.label), ["d", "a", "b", "to_enter", "shift_risk", "shift_notes", "no_eta", "bol_email"]);
eq("merge omits empty kinds", merged.some((r) => r.kind === "qb_review"), false);
eq("merge empty", mergeAttention({}), []);
eq("order constant", ATTENTION_ORDER, ["delivery_issue", "order_change", "to_enter", "qb_review", "shift_risk", "shift_notes", "no_eta", "bol_email"]);
eq("delivery issue first", ATTENTION_ORDER[0], "delivery_issue");

// ---------------------------------------------------------------- trk-03 delivery issue rows
const di = deliveryIssueRows([
  { job_id: "j9", invoice_number: "4600", load_number: 2, load_count: 3, accepted: "partial", damages: 1 },
  { job_id: "j8", invoice_number: null, load_number: null, load_count: null, accepted: "no", damages: 0 },
  { job_id: null, invoice_number: "4602", load_number: 1, load_count: 1, accepted: "yes", damages: true },
]);
eq("delivery issue label (load x of y)", di[0].label, "INV 4600 — partial, damaged · load 2 of 3");
eq("delivery issue href → logistics deep link", di[0].href, "/v2/logistics?job=j9");
eq("delivery issue parts", di[0].issue, { invoice: "4600", words: ["partial", "damaged"], load: 2, loads: 3 });
eq("delivery issue refused, no load", di[1].label, "INV — — refused");
eq("delivery issue no job → dashboard", di[2].href, "/v2/logistics");
eq("delivery issue damaged only", di[2].issue?.words, ["damaged"]);
eq("delivery issue kind", di.every((r) => r.kind === "delivery_issue"), true);
const manyDi = deliveryIssueRows(Array.from({ length: 7 }, (_, i) => ({ job_id: `j${i}`, invoice_number: String(i), load_number: null, load_count: null, accepted: "no", damages: 0 })));
eq("delivery issues use capRows", capRows(manyDi, "/v2/logistics").length, 6);
eq("countRow 0 → nothing", countRow("to_enter", 0, "0", "/v2/orders"), []);
eq("countRow 2", countRow("to_enter", 2, "2 to enter", "/v2/orders"), [{ kind: "to_enter", label: "2 to enter", detail: "", count: 2, href: "/v2/orders" }]);
const seven = Array.from({ length: 7 }, (_, i) => row("qb_review", `q${i}`));
const capped = capRows(seven, "/v2/board");
eq("cap 5 + more", capped.map((r) => r.label), ["q0", "q1", "q2", "q3", "q4", "+2 more"]);
eq("cap more row", { kind: capped[5].kind, count: capped[5].count, href: capped[5].href }, { kind: "qb_review", count: 2, href: "/v2/board" });
eq("cap ≤5 unchanged", capRows(seven.slice(0, 5), "/v2/board").length, 5);

const alerts: AlertJobRow[] = [
  { job_id: "j1", invoice_number: "4561", kind: "lines", summary: "Line 2 qty 40 → 48", created_at: "2026-12-09 15:00:00", open_logistics: 1 },
  { job_id: "j1", invoice_number: "4561", kind: "bol", summary: "Load 1 carrier changed", created_at: "2026-12-09 14:00:00", open_logistics: 1 },
  { job_id: "j2", invoice_number: "4570", kind: "lines", summary: "Line added", created_at: "2026-12-09 16:00:00", open_logistics: 0 },
];
const oc = orderChangeRows(alerts);
eq("order changes: one per job, newest job first", oc.map((r) => r.label), ["INV 4570: Line added", "INV 4561: Line 2 qty 40 → 48"]);
eq("order change href", oc[1].href, "/v2/board?job=j1");
eq("order change Reprint BOL on bol job", oc[1].extra, { label: "Reprint BOL", href: `/v2/logistics?job=${encodeURIComponent(alerts[1].job_id)}&changes=1` });
eq("order change no Reprint BOL on lines-only job", oc[0].extra, undefined);
eq("bol alert acked by logistics → no Reprint BOL",
  orderChangeRows([{ ...alerts[1], open_logistics: 0 }, alerts[0]])[0].extra, undefined);

// ---------------------------------------------------------------- line card states
const risk = new Set(["j-risk"]);
eq("no session → idle", lineState(false, null, risk), "idle");
eq("session on at-risk job → at_risk", lineState(true, "j-risk", risk), "at_risk");
eq("session on other job → on_track", lineState(true, "j-ok", risk), "on_track");
eq("session with no job (CC/HC) → on_track", lineState(true, null, risk), "on_track");
eq("minutesSince SQLite UTC", minutesSince("2026-12-09 23:35:00", at("2026-12-10T00:00:00Z")), 25);
eq("minutesSince ISO", minutesSince("2026-12-09T23:35:00.000Z", at("2026-12-10T00:00:00Z")), 25);
eq("minutesSince future clamps 0", minutesSince("2026-12-10 00:05:00", at("2026-12-10T00:00:00Z")), 0);
eq("minutesSince null", minutesSince(null, 0), null);

const failed = results.filter((r) => !r.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`manager selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
