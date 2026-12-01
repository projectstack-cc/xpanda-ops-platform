// src/lib/orders/desk.selfcheck.ts — ord-dash-01
// Self-check for the Orders desk builder (desk.ts). No DB, no network.
// Run with: npx tsx src/lib/orders/desk.selfcheck.ts   (from cutting-pilot/). Exits 1 on any failure.
import { etDateKey } from "../etDateTime";
import {
  addDaysEt, buildDesk, changeDetail, dimsDetail, etWeekRange, inAttentionScope, jobAttention, orderAttention, sheetNum, toEnterQueue, validDeskRange,
  type DeskInput, type DeskJobRow, type DeskLineRow, type DeskLoadChangeRow, type DeskScheduleRow, type DeskScopeJobRow,
} from "./desk";
import type { AttentionItem } from "../../types/ordersDesk";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}, expected ${e}`);
}

const TODAY = "2026-11-20"; // Friday
const PROCS = JSON.stringify([{ name: "Main Line", completed: false }]);

function scope(p: Partial<DeskScopeJobRow> & { id: string }): DeskScopeJobRow {
  return {
    invoice_number: `INV-${p.id}`, customer: "Acme", ship_date: "2026-11-25", status: "not_started", archived_at: null,
    method: "Delivery", ship_to_company: "Acme", ship_to_verified: "verified", processes: PROCS, ...p,
  };
}
const goodLine = (job_id: string, sort_order = 0): DeskLineRow => ({ job_id, part_number: "P1", description: "Block", dimensions: '2" x 48" x 96"', sort_order });
const rules = (items: AttentionItem[]) => items.map((i) => i.rule);

// ── ET bucketing, both stored shapes + DST ──────────────────────────────────────────────────────
eq("sqlite shape 03:30 UTC → prev ET day", etDateKey("2026-11-21 03:30:00"), "2026-11-20");
eq("ISO 04:59Z → prev ET day (EST)", etDateKey("2026-11-21T04:59:00.000Z"), "2026-11-20");
eq("ISO 05:00Z → same ET day (EST)", etDateKey("2026-11-21T05:00:00.000Z"), "2026-11-21");
eq("DST: Nov 1 03:59Z (EDT) → Oct 31", etDateKey("2026-11-01T03:59:00.000Z"), "2026-10-31");
eq("DST: Nov 1 04:00Z (EDT) → Nov 1", etDateKey("2026-11-01 04:00:00"), "2026-11-01");
eq("DST: Nov 2 04:30Z (EST) → Nov 1", etDateKey("2026-11-02 04:30:00"), "2026-11-01");
eq("DST: Nov 2 05:00Z (EST) → Nov 2", etDateKey("2026-11-02T05:00:00.000Z"), "2026-11-02");
eq("addDaysEt across DST", addDaysEt("2026-10-31", 2), "2026-11-02");
eq("addDaysEt negative across month", addDaysEt("2026-11-01", -1), "2026-10-31");

// ── etWeekRange ────────────────────────────────────────────────────────────────────────────────
eq("week: Monday", etWeekRange("2026-11-16"), { from: "2026-11-16", to: "2026-11-22" });
eq("week: Wednesday", etWeekRange("2026-11-18"), { from: "2026-11-16", to: "2026-11-22" });
eq("week: Saturday", etWeekRange("2026-11-21"), { from: "2026-11-16", to: "2026-11-22" });
eq("week: Sunday", etWeekRange("2026-11-22"), { from: "2026-11-16", to: "2026-11-22" });

// ── Range validation ───────────────────────────────────────────────────────────────────────────
eq("range ok", validDeskRange("2026-11-01", "2026-11-20").ok, true);
eq("range reversed", validDeskRange("2026-11-20", "2026-11-01").ok, false);
eq("range 92 days ok", validDeskRange("2026-08-21", "2026-11-20").ok, true);
eq("range 93 days", validDeskRange("2026-08-20", "2026-11-20").ok, false);
eq("range bad date", validDeskRange("2026-02-30", "2026-03-01").ok, false);

// ── Scope ──────────────────────────────────────────────────────────────────────────────────────
eq("scope: not_started future", inAttentionScope(scope({ id: "s1" }), TODAY), true);
eq("scope: in_production", inAttentionScope(scope({ id: "s1", status: "in_production" }), TODAY), true);
eq("scope: done", inAttentionScope(scope({ id: "s1", status: "done" }), TODAY), true);
eq("scope: loading excluded", inAttentionScope(scope({ id: "s1", status: "loading" }), TODAY), false);
eq("scope: shipped excluded", inAttentionScope(scope({ id: "s1", status: "shipped" }), TODAY), false);
eq("scope: archived excluded", inAttentionScope(scope({ id: "s1", archived_at: "2026-11-19 10:00:00" }), TODAY), false);
eq("scope: past ship date excluded", inAttentionScope(scope({ id: "s1", ship_date: "2026-11-19" }), TODAY), false);
eq("scope: today's ship date in", inAttentionScope(scope({ id: "s1", ship_date: TODAY }), TODAY), true);
eq("scope: Saturday ship date in", inAttentionScope(scope({ id: "s1", ship_date: "2026-11-21" }), TODAY), true);
eq("scope: no ship date in", inAttentionScope(scope({ id: "s1", ship_date: null }), TODAY), true);

// ── Rules ──────────────────────────────────────────────────────────────────────────────────────
eq("clean job: no rules", rules(jobAttention(scope({ id: "c" }), [goodLine("c")])), []);
eq("no_ship_date positive", rules(jobAttention(scope({ id: "a", ship_date: "  " }), [goodLine("a")])), ["no_ship_date"]);
eq("no_processes positive", rules(jobAttention(scope({ id: "a", processes: "[]" }), [goodLine("a")])), ["no_processes"]);
eq("no_processes null", rules(jobAttention(scope({ id: "a", processes: null }), [goodLine("a")])), ["no_processes"]);
eq("no_processes unknown names only", rules(jobAttention(scope({ id: "a", processes: '[{"name":"Saw","completed":false}]' }), [goodLine("a")])), ["no_processes"]);
{
  const one = jobAttention(scope({ id: "d" }), [goodLine("d", 0), { job_id: "d", part_number: "P2", description: "", dimensions: "", sort_order: 1 }]);
  eq("blank_dims one line", one.map((i) => [i.rule, i.detail]), [["blank_dims", "Line 2"]]);
  const two = jobAttention(scope({ id: "d" }), [
    { job_id: "d", part_number: "P5", description: "x", dimensions: " ", sort_order: 4 },
    goodLine("d", 0),
    { job_id: "d", part_number: "P2", description: "", dimensions: "", sort_order: 1 },
    { job_id: "d", part_number: "", description: "", dimensions: "", sort_order: 2 },  // fully empty: ignored, still numbered
    goodLine("d", 3),
  ]);
  eq("blank_dims two lines, sort_order numbering", two.map((i) => [i.rule, i.detail]), [["blank_dims", "Lines 2, 5"]]);
  eq("blank_dims fully empty row ignored", rules(jobAttention(scope({ id: "d" }), [goodLine("d", 0), { job_id: "d", part_number: "", description: " ", dimensions: "", sort_order: 1 }])), []);
  eq("dimsDetail none", dimsDetail([]), null);
}
eq("address unverified", jobAttention(scope({ id: "u", ship_to_verified: "unverified" }), [goodLine("u")]).map((i) => [i.rule, i.detail]), [["address_unverified", "unverified"]]);
eq("address unverifiable", jobAttention(scope({ id: "u", ship_to_verified: "unverifiable" }), [goodLine("u")]).map((i) => i.detail), ["unverifiable"]);
eq("address null → unverified", jobAttention(scope({ id: "u", ship_to_verified: null }), [goodLine("u")]).map((i) => i.detail), ["unverified"]);
eq("address verified not flagged", rules(jobAttention(scope({ id: "u", ship_to_verified: "verified" }), [goodLine("u")])), []);
eq("address corrected not flagged", rules(jobAttention(scope({ id: "u", ship_to_verified: "corrected" }), [goodLine("u")])), []);
eq("address kept_original not flagged", rules(jobAttention(scope({ id: "u", ship_to_verified: "kept_original" }), [goodLine("u")])), []);
eq("address: customer pickup excluded", rules(jobAttention(scope({ id: "u", ship_to_verified: "unverified", method: "Customer Pickup" }), [goodLine("u")])), []);
eq("address: Marina (ship-to) excluded", rules(jobAttention(scope({ id: "u", ship_to_verified: "unverified", ship_to_company: "Marina Foam LLC" }), [goodLine("u")])), []);
eq("address: Marina (customer) excluded", rules(jobAttention(scope({ id: "u", ship_to_verified: null, customer: "MARINA  FOAM" }), [goodLine("u")])), []);

// ── Schedule gaps ──────────────────────────────────────────────────────────────────────────────
{
  const sched = (p: Partial<DeskScheduleRow>): DeskScheduleRow => ({ invoice_number: "4610", ship_date: "2026-11-24", customer: "Acme", sheet_status: "Scheduled", match_job_id: null, ...p });
  // ord-dash-06: the gap rule now builds the To enter queue (same inclusion, grouped by invoice).
  eq("queue basic", toEnterQueue([sched({})], TODAY).map((g) => [g.invoice_number, g.sheet_status, g.ship_date, g.days]), [["4610", "Scheduled", "2026-11-24", ["2026-11-24"]]]);
  eq("queue: matched row dropped", toEnterQueue([sched({ match_job_id: "j1" })], TODAY).length, 0);
  eq("queue: suppressed when a job has the invoice (route has_job flag)", toEnterQueue([sched({ has_job: 1 })], TODAY).length, 0);
  eq("queue: archived job with the invoice → excluded", toEnterQueue([sched({ invoice_number: " 4610 " })], TODAY, new Set(["4610"])).length, 0);
  eq("queue: blank invoice dropped", toEnterQueue([sched({ invoice_number: "  " })], TODAY).length, 0);
  eq("queue: Marina kept", toEnterQueue([sched({ customer: "Marina Foam" })], TODAY).length, 1);
  eq("queue: yesterday kept", toEnterQueue([sched({ ship_date: "2026-11-19" })], TODAY).length, 1);
  eq("queue: day before yesterday dropped", toEnterQueue([sched({ ship_date: "2026-11-18" })], TODAY).length, 0);
  {
    const two = toEnterQueue([
      sched({ ship_date: "2026-11-26", load_count: "2", total_bdft: "1,200", delivery_time: "10:00AM", carrier: "", created_at: "2026-11-18 15:00:00", sort_order: 3 }),
      sched({ invoice_number: "4610 ", ship_date: "2026-11-24", load_count: 1, total_bdft: "", delivery_time: "8:00AM", carrier: "XPO", location: "Orlando", created_at: "2026-11-17 12:00:00", sort_order: 5 }),
    ], TODAY);
    eq("queue: invoice on two days → one item, summed loads/bdft, two days, earliest first_seen",
      two.map((g) => [g.invoice_number, g.ship_date, g.days, g.load_count, g.total_bdft, g.delivery_time, g.carrier, g.location, g.first_seen_at]),
      [["4610", "2026-11-24", ["2026-11-24", "2026-11-26"], 3, 1200, "8:00AM", "XPO", "Orlando", "2026-11-17 12:00:00"]]);
    const blankNums = toEnterQueue([sched({ load_count: "", total_bdft: null, carrier: " ", delivery_time: null, location: "" })], TODAY)[0];
    eq("queue: blank numerics / text → null", [blankNums.load_count, blankNums.total_bdft, blankNums.carrier, blankNums.delivery_time, blankNums.location], [null, null, null, null, null]);
    eq("sheetNum coercion", [sheetNum("2"), sheetNum(""), sheetNum(" 1,250.5 "), sheetNum("TBD"), sheetNum(null), sheetNum(3)], [2, null, 1250.5, null, null, 3]);
    eq("queue ordering: ship asc, then sheet sort_order, then invoice",
      toEnterQueue([
        sched({ invoice_number: "300", ship_date: "2026-11-25", sort_order: 1 }),
        sched({ invoice_number: "200", ship_date: "2026-11-24", sort_order: 7 }),
        sched({ invoice_number: "100", ship_date: "2026-11-24", sort_order: 7 }),
        sched({ invoice_number: "999", ship_date: "2026-11-24", sort_order: 2 }),
      ], TODAY).map((g) => g.invoice_number),
      ["999", "100", "200", "300"]);
  }
}

// ── Ordering ───────────────────────────────────────────────────────────────────────────────────
{
  const it = (rule: AttentionItem["rule"], ship_date: string | null, invoice_number: string): AttentionItem =>
    ({ rule, ship_date, invoice_number, job_id: rule === "schedule_gap" ? null : "j", customer: null, detail: null });
  eq("ordering: gaps first, ship asc nulls first, then invoice",
    orderAttention([
      it("no_processes", "2026-11-25", "200"),
      it("address_unverified", "2026-11-22", "300"),
      it("schedule_gap", "2026-11-24", "4610"),
      it("no_ship_date", null, "500"),
      it("blank_dims", "2026-11-22", "100"),
      it("schedule_gap", "2026-11-19", "4700"),
    ]).map((i) => `${i.rule}:${i.invoice_number}`),
    ["schedule_gap:4700", "schedule_gap:4610", "no_ship_date:500", "blank_dims:100", "address_unverified:300", "no_processes:200"]);
}

// ── buildDesk: KPIs + recent ───────────────────────────────────────────────────────────────────
{
  const job = (p: Partial<DeskJobRow> & { id: string; created_at: string }): DeskJobRow => ({
    invoice_number: `INV-${p.id}`, customer: "Acme", ship_date: "2026-11-25", status: "not_started", source: "packing_slip",
    total_bdft: 100, load_count: 1, line_count: 2, archived_at: null, ...p,
  });
  const weekJobs = [
    job({ id: "w1", created_at: "2026-11-20 14:00:00", total_bdft: 100.4 }),                     // today
    job({ id: "w2", created_at: "2026-11-21T03:30:00.000Z", total_bdft: null }),                 // today ET (ISO shape)
    job({ id: "w3", created_at: "2026-11-16 06:00:00", total_bdft: 50.3, archived_at: "x" }),     // Monday, archived counts
    job({ id: "w4", created_at: "2026-11-16 04:00:00", total_bdft: 999 }),                        // Sunday 11/15 ET — outside week
  ];
  const input: DeskInput = {
    from: "2026-11-18", to: "2026-11-19",                  // recent range doesn't include the week's Monday or today
    recentJobs: [
      job({ id: "r1", created_at: "2026-11-18T12:00:00.000Z" }),
      job({ id: "r2", created_at: "2026-11-20 03:00:00", line_count: 5 }),   // 11/19 ET
      job({ id: "r3", created_at: "2026-11-20 06:00:00" }),                 // 11/20 ET — outside to
      job({ id: "r4", created_at: "2026-11-18 04:59:00" }),                 // 11/17 ET — outside from
    ],
    weekJobs,
    scopeJobs: [
      scope({ id: "r2", ship_date: null, processes: "[]" }),   // two rules, one job
      scope({ id: "x1", ship_to_verified: "unverified" }),
      scope({ id: "x2", status: "shipped", ship_date: null }),
    ],
    lines: [goodLine("r2"), goodLine("x1")],
    schedule: [{ invoice_number: "4610", ship_date: "2026-11-19", customer: "Marina Foam", sheet_status: "Scheduled", match_job_id: null }],
  };
  const d = buildDesk(input, TODAY);
  eq("recent: exact ET cut, newest first", d.recent.map((r) => [r.id, r.created_et_date]), [["r2", "2026-11-19"], ["r1", "2026-11-18"]]);
  eq("recent: line_count + attention", [d.recent[0].line_count, d.recent[0].attention], [5, ["no_ship_date", "no_processes"]]);
  eq("recent: no attention when clean", d.recent[1].attention, []);
  eq("kpi entered_today (both shapes)", d.kpis.entered_today, 2);
  eq("kpi entered_week ignores from/to, archived counted", d.kpis.entered_week, 3);
  eq("kpi bdft_week null-safe + rounded", d.kpis.bdft_week, 151);
  eq("kpi attention_jobs distinct jobs", d.kpis.attention_jobs, 2);
  eq("kpi schedule_gaps === to_enter.length", [d.kpis.schedule_gaps, d.to_enter.length], [1, 1]);
  eq("to_enter carries the Marina gap", d.to_enter.map((t) => t.invoice_number), ["4610"]);
  eq("attention order (no schedule_gap items)", d.attention.map((i) => `${i.rule}:${i.job_id ?? i.invoice_number}`),
    ["no_ship_date:r2", "no_processes:r2", "address_unverified:x1"]);
  eq("attention[] has no schedule_gap", d.attention.some((i) => i.rule === "schedule_gap"), false);
}

// ── ord-dash-05: schedule_changed ─────────────────────────────────────────────────────────────
{
  const chg = (job_id: string, load_number: number, prev: string | null, display: string, changed_at: string, acked: string | null = null): DeskLoadChangeRow =>
    ({ job_id, load_number, prev_display: prev, display, changed_at, change_acked_at: acked });
  const base: DeskInput = { from: TODAY, to: TODAY, recentJobs: [], weekJobs: [], scopeJobs: [], lines: [], schedule: [] };
  const run = (scopeJobs: DeskScopeJobRow[], loadChanges: DeskLoadChangeRow[], extra: Partial<DeskInput> = {}) =>
    buildDesk({ ...base, scopeJobs, lines: scopeJobs.map((j) => goodLine(j.id)), loadChanges, ...extra }, TODAY);
  const changed = (d: ReturnType<typeof buildDesk>) => d.attention.filter((i) => i.rule === "schedule_changed");

  eq("changed: single load detail", changed(run([scope({ id: "c1" })], [chg("c1", 1, "Thurs 8:30AM", "Tues 8:30AM", "2026-11-19 12:00:00")])).map((i) => [i.job_id, i.detail]),
    [["c1", "Thurs 8:30AM → Tues 8:30AM"]]);
  eq("changed: acked rows ignored", changed(run([scope({ id: "c1" })], [chg("c1", 1, "A", "B", "2026-11-19 12:00:00", "2026-11-19 13:00:00")])).length, 0);
  eq("changed: no changed_at ignored", changed(run([scope({ id: "c1" })], [{ job_id: "c1", load_number: 1, prev_display: "A", display: "B", changed_at: null }])).length, 0);
  eq("changed: past ship date ignored", changed(run([scope({ id: "c1", ship_date: "2026-11-19" })], [chg("c1", 1, "A", "B", "2026-11-18 12:00:00")])).length, 0);
  eq("changed: shipped / loading / archived ignored",
    changed(run([
      scope({ id: "s", status: "shipped" }), scope({ id: "l", status: "loading" }), scope({ id: "a", archived_at: "2026-11-19 10:00:00" }),
    ], [chg("s", 1, "A", "B", "2026-11-19 12:00:00"), chg("l", 1, "A", "B", "2026-11-19 12:00:00"), chg("a", 1, "A", "B", "2026-11-19 12:00:00")])).length, 0);
  {
    const d = run([scope({ id: "m" })], [
      chg("m", 3, "Mon 9:00AM", "Tues 9:00AM", "2026-11-19 12:00:00"),
      chg("m", 1, "Mon 8:00AM", "Tues 8:00AM", "2026-11-19 12:00:00"),
      chg("m", 2, "Mon 8:30AM", "Tues 8:30AM", "2026-11-19 12:00:00", "2026-11-19 13:00:00"), // acked: dropped
    ]);
    eq("changed: one item per job, multi-load detail by load number", changed(d).map((i) => [i.job_id, i.detail]),
      [["m", "Load 1: Mon 8:00AM → Tues 8:00AM; Load 3: Mon 9:00AM → Tues 9:00AM"]]);
  }
  eq("changed: one changed load that isn't load 1 is prefixed", changeDetail([chg("x", 2, "A", "B", "2026-11-19 12:00:00")]), "Load 2: A → B");
  eq("changed: +N more after 3 loads",
    changeDetail([1, 2, 3, 4, 5].map((n) => chg("x", n, `P${n}`, `D${n}`, "2026-11-19 12:00:00"))),
    "Load 1: P1 → D1; Load 2: P2 → D2; Load 3: P3 → D3; +2 more");
  eq("changed: null prev_display → —", changeDetail([chg("x", 1, null, "Wed 7:00AM", "2026-11-19 12:00:00")]), "— → Wed 7:00AM");
  eq("changed: no rows → null", changeDetail([]), null);
  {
    const d = run(
      [scope({ id: "old", invoice_number: "100" }), scope({ id: "new", invoice_number: "200" }), scope({ id: "nl", invoice_number: "300", processes: "[]" })],
      [chg("old", 1, "A", "B", "2026-11-18 12:00:00"), chg("new", 1, "C", "D", "2026-11-19 12:00:00"), chg("nl", 1, "E", "F", "2026-11-17T12:00:00.000Z")],
      { schedule: [{ invoice_number: "4610", ship_date: "2026-11-24", customer: "Gap Co", sheet_status: "Scheduled", match_job_id: null }] }
    );
    eq("changed: newest change first, before job rules (gap now in to_enter)",
      d.attention.map((i) => `${i.rule}:${i.job_id ?? i.invoice_number}`),
      ["schedule_changed:new", "schedule_changed:old", "schedule_changed:nl", "no_processes:nl"]);
    eq("changed: attention_jobs counts changed-only jobs", d.kpis.attention_jobs, 3);
    eq("changed: schedule_gaps unaffected", d.kpis.schedule_gaps, 1);
  }
  {
    // The row badge list carries the rule too (recent row for an in-scope changed job).
    const job: DeskJobRow = { id: "c1", invoice_number: "INV-c1", customer: "Acme", ship_date: "2026-11-25", status: "not_started", source: "manual",
      total_bdft: 1, load_count: 1, line_count: 1, created_at: "2026-11-20 14:00:00", archived_at: null };
    const d = run([scope({ id: "c1" })], [chg("c1", 1, "A", "B", "2026-11-19 12:00:00")], { recentJobs: [job] });
    eq("changed: recent row attention includes schedule_changed", d.recent[0].attention, ["schedule_changed"]);
  }
}

// ── ord-dash-05: basis = ship ──────────────────────────────────────────────────────────────────
{
  const job = (p: Partial<DeskJobRow> & { id: string }): DeskJobRow => ({
    invoice_number: `INV-${p.id}`, customer: "Acme", ship_date: "2026-11-25", status: "not_started", source: "packing_slip",
    total_bdft: 100, load_count: 1, line_count: 1, created_at: "2026-11-01 14:00:00", archived_at: null, ...p,
  });
  const recentJobs = [
    job({ id: "b", ship_date: "2026-11-27", invoice_number: "200" }),
    job({ id: "a", ship_date: "2026-11-24", invoice_number: "300" }),
    job({ id: "c", ship_date: "2026-11-27", invoice_number: "100", status: "shipped", archived_at: "2026-11-27 10:00:00" }),
    job({ id: "out", ship_date: "2026-11-30" }),
    job({ id: "blank", ship_date: "" }),
    job({ id: "slash", ship_date: "11/25/2026" }),
  ];
  const input: DeskInput = { from: "2026-11-23", to: "2026-11-29", basis: "ship", recentJobs, weekJobs: [], scopeJobs: [], lines: [], schedule: [] };
  const d = buildDesk(input, TODAY);
  eq("ship basis: ship_date cut, ship asc then invoice, archived + shipped kept", d.recent.map((r) => r.id), ["a", "c", "b"]);
  eq("ship basis: archived flagged, created_et_date still set", [d.recent[1].archived, d.recent[0].created_et_date], [true, "2026-11-01"]);
  eq("entered basis (default) unchanged: created_at cut", buildDesk({ ...input, basis: undefined, from: "2026-11-01", to: "2026-11-01" }, TODAY).recent.length, 6);
}

const failed = results.filter((r) => !r.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`desk selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
