// src/components/schedule/holiday.selfcheck.ts — sched-xmas-01
// Self-check for the Schedule TV holiday date gate (holiday.ts). No DB, no clock. Run with:
//   npx tsx --tsconfig tsconfig.json src/components/schedule/holiday.selfcheck.ts  (from cutting-pilot/).
import { isHolidaySeason, holidayFor, holidayStrip, daysToChristmas } from "./holiday";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  results.push({ name, pass: a === e, detail: `got ${a}, expected ${e}` });
}

eq("Dec 17 off", isHolidaySeason("2026-12-17"), false);
eq("Dec 18 on", isHolidaySeason("2026-12-18"), true);
eq("Dec 20 on", isHolidaySeason("2026-12-20"), true);
eq("strip Dec 18", holidayStrip("2026-12-18"), { en: "7 days to Christmas", es: "Faltan 7 días para Navidad" });
eq("Dec 21 on", isHolidaySeason("2026-12-21"), true);
eq("Dec 31 on", isHolidaySeason("2026-12-31"), true);
eq("Jan 2 on", isHolidaySeason("2027-01-02"), true);
eq("Jan 3 off", isHolidaySeason("2027-01-03"), false);
eq("Jan 4 off", isHolidaySeason("2027-01-04"), false);

eq("n Dec 21", daysToChristmas("2026-12-21"), 4);
eq("n Dec 24", daysToChristmas("2026-12-24"), 1);
eq("strip Dec 21", holidayStrip("2026-12-21"), { en: "4 days to Christmas", es: "Faltan 4 días para Navidad" });
eq("strip Dec 24", holidayStrip("2026-12-24"), { en: "1 day to Christmas", es: "Falta 1 día para Navidad" });
eq("strip Dec 25", holidayStrip("2026-12-25").en, "Merry Christmas!");
eq("strip Dec 28", holidayStrip("2026-12-28").en, "Happy New Year!");
eq("strip Jan 1", holidayStrip("2027-01-01").en, "Happy New Year!");

eq("day Dec 24", holidayFor("2026-12-24")?.closed, true);
eq("day Dec 25", holidayFor("2026-12-25")?.closed, true);
eq("day Jan 1", holidayFor("2027-01-01")?.en, "Happy New Year");
eq("day Dec 23", holidayFor("2026-12-23"), undefined);

const failed = results.filter((x) => !x.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`holiday selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
