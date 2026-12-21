// src/lib/cutting/hcCounts.selfcheck.ts — hc-01
// Dev self-check for the pure parts of hcCounts.ts. Not part of the build path.
import { defaultCountShift, etWallToMs, missingShifts, validateCount } from "./hcCounts";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export function runHcCountsSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const eq = (name: string, got: unknown, want: unknown) =>
    results.push({ name, pass: got === want, detail: `got ${String(got)}, want ${String(want)}` });
  const hm = (h: number, m: number) => h * 60 + m;

  // ── default shift ──
  eq("operator 2nd at 13:30 -> 2nd", defaultCountShift("2nd", hm(13, 30)), "2nd");
  eq("operator 1st at 21:45 -> 1st", defaultCountShift(" 1st ", hm(21, 45)), "1st");
  eq("3rd falls back to clock (10:00 -> 1st)", defaultCountShift("3rd", hm(10, 0)), "1st");
  eq("null, 12:59 -> 1st (running)", defaultCountShift(null, hm(12, 59)), "1st");
  eq("null, 13:00 -> 1st (ending)", defaultCountShift(null, hm(13, 0)), "1st");
  eq("null, 14:00 overlap -> 1st (ending)", defaultCountShift(null, hm(14, 0)), "1st");
  eq("null, 14:29 -> 1st", defaultCountShift(null, hm(14, 29)), "1st");
  eq("null, 14:30 -> 2nd (running)", defaultCountShift(null, hm(14, 30)), "2nd");
  eq("null, 21:29 -> 2nd (running)", defaultCountShift(null, hm(21, 29)), "2nd");
  eq("null, 21:30 -> 2nd (ending)", defaultCountShift(null, hm(21, 30)), "2nd");
  eq("null, 22:29 -> 2nd", defaultCountShift(null, hm(22, 29)), "2nd");
  eq("null, 22:30 -> 2nd (just ended)", defaultCountShift(null, hm(22, 30)), "2nd");
  eq("null, 05:59 -> 1st", defaultCountShift(null, hm(5, 59)), "1st");
  eq("null, 06:00 -> 1st", defaultCountShift(null, hm(6, 0)), "1st");

  // ── validation ──
  const ok = { holed_8: 60, holed_10: 0, blanks: 12 };
  eq("valid", validateCount(ok).ok, true);
  eq("zeros valid", validateCount({ holed_8: 0, holed_10: 0, blanks: 0 }).ok, true);
  eq("9999 valid", validateCount({ ...ok, blanks: 9999 }).ok, true);
  eq("10000 refused", validateCount({ ...ok, blanks: 10000 }).ok, false);
  eq("negative refused", validateCount({ ...ok, holed_8: -1 }).ok, false);
  eq("missing refused", validateCount({ holed_8: 1, holed_10: 2 }).ok, false);
  eq("null refused", validateCount({ ...ok, holed_10: null }).ok, false);
  eq("string refused", validateCount({ ...ok, holed_10: "5" }).ok, false);
  eq("fraction refused", validateCount({ ...ok, holed_10: 1.5 }).ok, false);
  eq("shift 3rd refused", validateCount({ ...ok, shift: "3rd" }).ok, false);
  const s = validateCount({ ...ok, shift: "2nd", note: "  hi  " });
  eq("shift kept", s.ok && s.value.shift, "2nd");
  eq("note trimmed", s.ok && s.value.note, "hi");
  eq("note 201 refused", validateCount({ ...ok, note: "x".repeat(201) }).ok, false);
  eq("blank note -> null", (() => { const v = validateCount({ ...ok, note: "  " }); return v.ok && v.value.note; })(), null);

  // ── ET wall clock -> instant (DST both ways) ──
  eq("Dec 14:30 ET = 19:30Z", new Date(etWallToMs("2026-12-21", hm(14, 30))).toISOString(), "2026-12-21T19:30:00.000Z");
  eq("Jul 14:30 ET = 18:30Z", new Date(etWallToMs("2026-07-01", hm(14, 30))).toISOString(), "2026-07-01T18:30:00.000Z");

  // ── missing shifts (Mon 2026-12-21, EST; Sat/Sun 12-19/12-20 before it) ──
  const at = (iso: string) => Date.parse(iso);
  const run1st = { started_at: "2026-12-21 12:00:00", ended_at: "2026-12-21 13:00:00" }; // 7:00–8:00 AM ET
  const key = (m: { date: string; shift: string }[]) => m.map((x) => `${x.date} ${x.shift}`).join(",");
  eq("1st run, 2:29 PM -> not yet", key(missingShifts(at("2026-12-21T19:29:00Z"), [run1st], [])), "");
  eq("1st run, 2:30 PM -> flagged", key(missingShifts(at("2026-12-21T19:30:00Z"), [run1st], [])), "2026-12-21 1st");
  eq("late count clears", key(missingShifts(at("2026-12-21T20:00:00Z"), [run1st], [{ count_date: "2026-12-21", shift: "1st" }])), "");
  eq("other shift's count doesn't clear", key(missingShifts(at("2026-12-21T20:00:00Z"), [run1st], [{ count_date: "2026-12-21", shift: "2nd" }])), "2026-12-21 1st");
  eq("no run -> no flag", key(missingShifts(at("2026-12-21T23:59:00Z"), [], [])), "");
  eq("weekend, no run -> no flag", key(missingShifts(at("2026-12-20T23:59:00Z"), [], [])), "");
  const open1st = { started_at: "2026-12-21 18:00:00", ended_at: null }; // 1:00 PM ET, still open
  eq("open run overlapping 1st and 2nd, 10:30 PM", key(missingShifts(at("2026-12-22T03:30:00Z"), [open1st], [])), "2026-12-21 1st,2026-12-21 2nd");
  const yest2nd = { started_at: "2026-12-20 20:00:00", ended_at: "2026-12-20 23:00:00" }; // Sun 3–6 PM ET
  eq("yesterday's 2nd flagged", key(missingShifts(at("2026-12-21T15:00:00Z"), [yest2nd], [])), "2026-12-20 2nd");
  const old = { started_at: "2026-12-18 20:00:00", ended_at: "2026-12-18 23:00:00" };
  eq("3 days ago not checked", key(missingShifts(at("2026-12-21T15:00:00Z"), [old], [])), "");
  const edge = { started_at: "2026-12-21 19:30:00", ended_at: "2026-12-21 20:00:00" }; // 2:30–3:00 PM: 2nd only
  eq("run starting at 1st end -> 1st not flagged", key(missingShifts(at("2026-12-22T04:00:00Z"), [edge], [])), "2026-12-21 2nd");
  const pre = { started_at: "2026-12-21 10:00:00", ended_at: "2026-12-21 11:00:00" }; // 5–6 AM: no shift
  eq("run ending at 1st start -> no flag", key(missingShifts(at("2026-12-22T04:00:00Z"), [pre], [])), "");

  return { pass: results.every((r) => r.pass), results };
}
