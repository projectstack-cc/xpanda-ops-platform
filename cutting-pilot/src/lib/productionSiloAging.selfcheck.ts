// src/lib/productionSiloAging.selfcheck.ts
// Self-check for blockKind and the molding picker's minimum-aging rule (mold-02). Pure.
import { ageOfSilo, blockKind, limitNote, underMinimumNotes } from "./productionSiloAging";

export function runProductionSiloAgingSelfCheck() {
  const results: { name: string; pass: boolean; detail?: string }[] = [];
  const eq = (name: string, got: unknown, want: unknown) =>
    results.push({ name, pass: JSON.stringify(got) === JSON.stringify(want), detail: JSON.stringify(got) });

  for (const s of ["1.0 RC", "1.0RC-50", "100%RC", "1.25 rc"]) eq(`rc: ${s}`, blockKind(s), "rc");
  for (const s of ["2.5 V", "1.0V-44", "1.0 v"]) eq(`v: ${s}`, blockKind(s), "v");
  for (const s of ["1.0", "", null, "Virgin", "ARC 1.0", "RC/V", "HV 2.0"]) eq(`neither: ${s}`, blockKind(s), null);

  const now = Date.UTC(2026, 11, 17, 18, 0, 0);
  const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
  const keys = (kind: "rc" | "v" | null, fullH: number, rc: number | null, v: number | null) =>
    underMinimumNotes(
      ageOfSilo({ state: "full", fill_started_at: ago(fullH + 1), full_at: ago(fullH), aging_min_rc_h: rc, aging_min_v_h: v }, now),
      kind,
      now
    ).map((n) => n.key.split(".").pop());
  eq("5 h, RC 2 / V 18: RC sheet", keys("rc", 5, 2, 18), []);
  eq("5 h, RC 2 / V 18: V sheet", keys("v", 5, 2, 18), ["underV"]);
  eq("1 h, RC 2 / V 18: RC sheet", keys("rc", 1, 2, 18), ["underRc"]);
  eq("no RC minimum: RC sheet", keys("rc", 5, null, 18), []);
  eq("no V minimum: V sheet", keys("v", 1, 2, null), []);
  eq("neither kind, one passed", keys(null, 5, 2, 18), []);
  eq("neither kind, both ahead", keys(null, 1, 2, 18), ["confirmUnder", "rcReadyAt", "vReadyAt"]);
  eq("neither kind, one missing", keys(null, 1, null, 18), []);

  const limit = (h: number) =>
    limitNote(ageOfSilo({ state: "in_use", fill_started_at: ago(h), full_at: ago(h - 1), aging_min_rc_h: null, aging_min_v_h: null }, now))?.tone ?? null;
  eq("59 / 61 / 73 h", [limit(59), limit(61), limit(73)], [null, "warn", "over"]);

  return { pass: results.every((r) => r.pass), results };
}
