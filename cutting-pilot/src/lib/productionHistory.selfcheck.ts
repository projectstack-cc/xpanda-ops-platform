// src/lib/productionHistory.selfcheck.ts
// Guarded dev self-check for productionHistory.ts. Mirrors productionNumbering.selfcheck.ts's
// shape: a check()/results table, one exported run*SelfCheck() function. Not part of the
// production build path.
import { agingHours, filtersToQuery, parseUtcTs, sheetClock } from "./productionHistory";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export function runProductionHistorySelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });

  const a = agingHours("2026-09-28 12:00:00", "2026-09-27 12:00:00");
  check("agingHours 24h", a === 24, String(a));
  const b = agingHours("2026-09-28 12:30:00", "2026-09-28 12:00:00");
  check("agingHours 0.5h", b === 0.5, String(b));
  check("agingHours negative -> null", agingHours("2026-09-27 12:00:00", "2026-09-28 12:00:00") === null);
  check("agingHours null created -> null", agingHours(null, "2026-09-28 12:00:00") === null);
  check("agingHours null full_at -> null", agingHours("2026-09-28 12:00:00", null) === null);
  check("agingHours garbage -> null", agingHours("not a date", "2026-09-28 12:00:00") === null);

  // D1 stamp and ISO parse to the same UTC instant.
  check(
    "parseUtcTs stamp == ISO Z",
    parseUtcTs("2026-09-28 12:00:00") === Date.UTC(2026, 8, 28, 12, 0, 0) &&
      parseUtcTs("2026-09-28T12:00:00Z") === Date.UTC(2026, 8, 28, 12, 0, 0)
  );

  // Sheet times (mold-02): ET clock, with the date only when it is not the sheet's own.
  const plain = (s: string | null) => s?.replace(/\s/g, " ");
  check("sheetClock same day", plain(sheetClock("2026-12-17 15:07:00", "2026-12-17")) === "10:07 AM");
  check("sheetClock next day", plain(sheetClock("2026-12-18 19:15:00", "2026-12-17")) === "12/18 2:15 PM");
  check("sheetClock after UTC midnight is still the ET day", plain(sheetClock("2026-12-18 02:00:00", "2026-12-17")) === "9:00 PM");
  check("sheetClock null", sheetClock(null, "2026-12-17") === null);

  const q = filtersToQuery({ from: "2026-09-01", to: "2026-09-28", supplier: "", bead_type: "  ", lot: "L1" });
  check("filtersToQuery omits blanks", q === "from=2026-09-01&to=2026-09-28&lot=L1", q);

  return { pass: results.every((r) => r.pass), results };
}
