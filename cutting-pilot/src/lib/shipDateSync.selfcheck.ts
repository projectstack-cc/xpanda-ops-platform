// src/lib/shipDateSync.selfcheck.ts
// Guarded dev self-check for shipDateSync.ts's pure decision logic (ship-days-02) — no D1. Mirrors
// loadTimesSync.selfcheck.ts's shape: a check()/results table, one exported run*SelfCheck().
// Cases mirror live prod on 2026-11-30.
import {
  dayLabel,
  decideOrderShipDate,
  isIsoDay,
  pickBolRedates,
  scheduleDayForJob,
  stripRenderOverrideKey,
  type BolRedateInputBol,
  type BolRedateInputLoad,
} from "./shipDateSync";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export function runShipDateSyncSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });
  const eq = (name: string, got: unknown, want: unknown) =>
    check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));

  // ── isIsoDay ──────────────────────────────────────────────────────────────────────────────
  eq("isIsoDay plain", isIsoDay("2026-12-01"), true);
  eq("isIsoDay with time suffix", isIsoDay(" 2026-12-01 00:00:00"), true);
  eq("isIsoDay blank", isIsoDay(""), false);
  eq("isIsoDay M/D", isIsoDay("12/1/2026"), false);

  // ── 1. scheduleDayForJob ──────────────────────────────────────────────────────────────────
  eq("earliest day wins", scheduleDayForJob([{ ship_date: "2026-12-03" }, { ship_date: "2026-12-02" }, { ship_date: "2026-12-04" }]), "2026-12-02");
  eq("null/invalid ignored", scheduleDayForJob([{ ship_date: null }, { ship_date: "Tues" }, { ship_date: "2026-12-03" }]), "2026-12-03");
  eq("no rows → null", scheduleDayForJob([]), null);
  eq("only invalid → null", scheduleDayForJob([{ ship_date: null }, { ship_date: "" }]), null);

  // ── 2–5. decideOrderShipDate ──────────────────────────────────────────────────────────────
  const base = { scheduleDay: "2026-12-01", jobStatus: "done", anyLoadShipped: false };
  eq("INV 4608 → change 11-23→12-01", decideOrderShipDate({ ...base, current: "2026-11-23" }), { kind: "change", from: "2026-11-23", to: "2026-12-01" });
  eq("no schedule day → none", decideOrderShipDate({ ...base, current: "2026-11-23", scheduleDay: null }), { kind: "none" });
  eq("invalid schedule day → none", decideOrderShipDate({ ...base, current: "2026-11-23", scheduleDay: "Tues" }), { kind: "none" });
  eq("INV 4596 blank → hold", decideOrderShipDate({ ...base, current: "" }), { kind: "hold" });
  eq("null current → hold", decideOrderShipDate({ ...base, current: null }), { kind: "hold" });
  eq("whitespace current → hold", decideOrderShipDate({ ...base, current: "   " }), { kind: "hold" });
  eq("status shipped → frozen", decideOrderShipDate({ ...base, current: "2026-11-23", jobStatus: "shipped" }), { kind: "frozen" });
  eq("a load shipped → frozen", decideOrderShipDate({ ...base, current: "2026-11-23", anyLoadShipped: true }), { kind: "frozen" });
  eq("blank + shipped loads → hold (hold wins)", decideOrderShipDate({ ...base, current: "", anyLoadShipped: true }), { kind: "hold" });
  eq("same day with time suffix → same", decideOrderShipDate({ ...base, current: "2026-12-01 00:00:00" }), { kind: "same" });

  // ── 6. INV 4615 split: loads 6–10 move to 12-03 ───────────────────────────────────────────
  const bol = (n: number | null, date: string | null, created: string, over: Partial<BolRedateInputBol> = {}): BolRedateInputBol => ({
    id: `b${n ?? "x"}-${created}`,
    bol_number: n == null ? "4615" : `4615-${String(n).padStart(2, "0")}`,
    load_number: n,
    date,
    is_master_bol: 0,
    created_at: created,
    ...over,
  });
  const load = (n: number, ship_date: string | null, loading_status: string | null = "scheduled"): BolRedateInputLoad => ({ load_number: n, ship_date, loading_status });
  const nums = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const r4615 = pickBolRedates({
    orderDay: "2026-12-02",
    oneLoadJob: false,
    bols: nums.map((n) => bol(n, "2026-12-02", `2026-11-2${n % 9} 10:00:00`)),
    loads: nums.map((n) => load(n, n <= 5 ? "2026-12-02" : "2026-12-03")),
  });
  eq("4615: exactly -06…-10 re-dated", r4615.map((r) => r.bol_number), ["4615-06", "4615-07", "4615-08", "4615-09", "4615-10"]);
  eq("4615: all to 12-03 from 12-02", r4615.every((r) => r.from === "2026-12-02" && r.to === "2026-12-03"), true);

  // ── 7. newest BOL per load wins ───────────────────────────────────────────────────────────
  const r7 = pickBolRedates({
    orderDay: "2026-12-01",
    oneLoadJob: false,
    bols: [bol(1, "2026-11-20", "2026-11-20 08:00:00", { id: "old" }), bol(1, "2026-12-01", "2026-11-25 08:00:00", { id: "new" })],
    loads: [load(1, "2026-12-01")],
  });
  eq("older wrong-dated BOL on the same load not returned", r7, []);
  const r7b = pickBolRedates({
    orderDay: "2026-12-01",
    oneLoadJob: false,
    bols: [bol(1, "2026-12-01", "2026-11-20 08:00:00", { id: "old" }), bol(1, "2026-11-23", "2026-11-25 08:00:00", { id: "new" })],
    loads: [load(1, "2026-12-01")],
  });
  eq("newest BOL is the one re-dated", r7b.map((r) => r.id), ["new"]);

  // ── 8. null-load BOL ──────────────────────────────────────────────────────────────────────
  const r8 = pickBolRedates({ orderDay: "2026-12-01", oneLoadJob: true, bols: [bol(null, "2026-11-23", "2026-11-20 08:00:00")], loads: [load(1, "2026-12-01")] });
  eq("single null-load BOL on a one-load job → load 1, re-dated", r8.map((r) => [r.load_number, r.from, r.to]), [[1, "2026-11-23", "2026-12-01"]]);
  const r8b = pickBolRedates({ orderDay: "2026-12-01", oneLoadJob: false, bols: [bol(null, "2026-11-23", "2026-11-20 08:00:00")], loads: [load(1, "2026-12-01"), load(2, "2026-12-01")] });
  eq("null-load BOL on a multi-load job → ignored", r8b, []);

  // ── 9. shipped/archived loads and master BOLs ─────────────────────────────────────────────
  for (const st of ["in_transit", "delivered", "archived"]) {
    const r = pickBolRedates({ orderDay: "2026-12-01", oneLoadJob: true, bols: [bol(1, "2026-11-23", "2026-11-20 08:00:00")], loads: [load(1, "2026-12-01", st)] });
    eq(`${st} load → no re-date`, r, []);
  }
  const r9 = pickBolRedates({
    orderDay: "2026-12-01", oneLoadJob: true,
    bols: [bol(1, "2026-11-23", "2026-11-20 08:00:00", { is_master_bol: 1 })],
    loads: [load(1, "2026-12-01")],
  });
  eq("master BOL → no re-date", r9, []);

  // ── 10. blank load ship_date falls back to orderDay ───────────────────────────────────────
  const r10 = pickBolRedates({ orderDay: "2026-12-01", oneLoadJob: false, bols: [bol(2, "2026-11-23", "2026-11-20 08:00:00")], loads: [load(2, "")] });
  eq("blank load ship_date → orderDay", r10.map((r) => r.to), ["2026-12-01"]);
  const r10b = pickBolRedates({ orderDay: "2026-12-01", oneLoadJob: false, bols: [bol(3, "2026-11-23", "2026-11-20 08:00:00")], loads: [] });
  eq("no load row → orderDay", r10b.map((r) => r.to), ["2026-12-01"]);

  // ── 11. stripRenderOverrideKey ────────────────────────────────────────────────────────────
  eq("null → untouched", stripRenderOverrideKey(null, "date"), { value: null, changed: false, malformed: false });
  eq("empty → untouched", stripRenderOverrideKey("", "date"), { value: "", changed: false, malformed: false });
  const noKey = JSON.stringify({ sealNumber: "123" });
  eq("key absent → untouched", stripRenderOverrideKey(noKey, "date"), { value: noKey, changed: false, malformed: false });
  eq("key present → removed, others kept", stripRenderOverrideKey(JSON.stringify({ date: "2026-12-02", sealNumber: "123" }), "date"), {
    value: JSON.stringify({ sealNumber: "123" }), changed: true, malformed: false,
  });
  eq("malformed JSON → untouched + flagged", stripRenderOverrideKey("{date:", "date"), { value: "{date:", changed: false, malformed: true });
  eq("array → untouched + flagged", stripRenderOverrideKey("[1]", "date"), { value: "[1]", changed: false, malformed: true });

  // ── 12. dayLabel ──────────────────────────────────────────────────────────────────────────
  eq('dayLabel("2026-12-01")', dayLabel("2026-12-01"), "Tues 12/1");
  eq('dayLabel("2026-11-23")', dayLabel("2026-11-23"), "Mon 11/23");
  eq('dayLabel("")', dayLabel(""), "—");
  eq('dayLabel("bad")', dayLabel("bad"), "—");

  return { pass: results.every((r) => r.pass), results };
}
