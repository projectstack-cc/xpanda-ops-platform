// src/lib/reports/range.selfcheck.ts — ord-dash-05
// Self-check for the Reports / Orders-desk range presets (range.ts). No DB, no clock.
// Run with: npx tsx --tsconfig tsconfig.json src/lib/reports/range.selfcheck.ts  (from cutting-pilot/).
import { presetRange, validRange } from "./range";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  results.push({ name, pass: a === e, detail: `got ${a}, expected ${e}` });
}
const r = (from: string, to: string) => ({ from, to });

// Existing presets (unchanged behaviour).
eq("this_week on Wed", presetRange("this_week", "2026-12-02"), r("2026-11-30", "2026-12-02"));
eq("last_7 on Wed", presetRange("last_7", "2026-12-02"), r("2026-11-26", "2026-12-02"));
eq("last_30 on Wed", presetRange("last_30", "2026-12-02"), r("2026-11-03", "2026-12-02"));

// Monday 2026-11-30
eq("week_full on Mon", presetRange("week_full", "2026-11-30"), r("2026-11-30", "2026-12-06"));
eq("next_week on Mon", presetRange("next_week", "2026-11-30"), r("2026-12-07", "2026-12-13"));
eq("next_2_weeks on Mon", presetRange("next_2_weeks", "2026-11-30"), r("2026-12-07", "2026-12-20"));
// Wednesday 2026-12-02
eq("week_full on Wed", presetRange("week_full", "2026-12-02"), r("2026-11-30", "2026-12-06"));
eq("next_week on Wed", presetRange("next_week", "2026-12-02"), r("2026-12-07", "2026-12-13"));
eq("next_2_weeks on Wed", presetRange("next_2_weeks", "2026-12-02"), r("2026-12-07", "2026-12-20"));
// Sunday 2026-12-06 (belongs to the week starting Mon 11/30)
eq("week_full on Sun", presetRange("week_full", "2026-12-06"), r("2026-11-30", "2026-12-06"));
eq("next_week on Sun", presetRange("next_week", "2026-12-06"), r("2026-12-07", "2026-12-13"));
eq("next_2_weeks on Sun", presetRange("next_2_weeks", "2026-12-06"), r("2026-12-07", "2026-12-20"));
// Month / year boundary: Wed 2026-12-30
eq("week_full on 12/30", presetRange("week_full", "2026-12-30"), r("2026-12-28", "2027-01-03"));
eq("next_week on 12/30", presetRange("next_week", "2026-12-30"), r("2027-01-04", "2027-01-10"));
eq("next_2_weeks on 12/30", presetRange("next_2_weeks", "2026-12-30"), r("2027-01-04", "2027-01-17"));
// Every new preset is a valid range (≤ 92 days).
eq("new presets validate", ["week_full", "next_week", "next_2_weeks"].map((p) => { const x = presetRange(p as "week_full", "2026-12-30"); return validRange(x.from, x.to).ok; }), [true, true, true]);

const failed = results.filter((x) => !x.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`range selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
