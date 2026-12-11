// src/lib/schedule/rollingWindow.selfcheck.ts — sched-roll-01
// Self-check for the Schedule TV rolling window (rollingWindow.ts) + the birthdays refactor.
// No DB, no clock. Run with:
//   npx tsx --tsconfig tsconfig.json src/lib/schedule/rollingWindow.selfcheck.ts  (from cutting-pilot/).
import {
  rollingWindowDates,
  shipWeekTabForDate,
  windowWeekTabs,
  bandRangeLabel,
  weekTagFor,
} from "./rollingWindow";
import { birthdaysForColumn, birthdaysForDate, parseWeekMonday } from "../../components/schedule/birthdays";
import type { Birthday } from "../../types/schedule";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  results.push({ name, pass: a === e, detail: `got ${a}, expected ${e}` });
}

// Window dates.
eq("Mon 12-14", rollingWindowDates("2026-12-14"), [
  "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22",
]);
eq("Tue 12-15", rollingWindowDates("2026-12-15"), [
  "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23",
]);
eq("Fri 12-18", rollingWindowDates("2026-12-18"), [
  "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28",
]);
const weekendWin = [
  "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29",
];
eq("Sat 12-19", rollingWindowDates("2026-12-19"), weekendWin);
eq("Sun 12-20", rollingWindowDates("2026-12-20"), weekendWin);
eq("Wed 12-30 year rollover", rollingWindowDates("2026-12-30"), [
  "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07",
]);
eq("Wed 12-30 tabs", windowWeekTabs("2026-12-30"), ["12-28-26", "1-4-27"]);

// Tabs.
eq("tabs Mon 12-14", windowWeekTabs("2026-12-14"), ["12-14-26", "12-21-26"]);
eq("tabs Fri 12-18", windowWeekTabs("2026-12-18"), ["12-14-26", "12-21-26", "12-28-26"]);
eq("tabs Sat 12-19", windowWeekTabs("2026-12-19"), ["12-21-26", "12-28-26"]);
eq("tab of Sun 12-27", shipWeekTabForDate("2026-12-27"), "12-21-26");
eq("tab of Mon 12-21", shipWeekTabForDate("2026-12-21"), "12-21-26");
eq("tab of Fri 2027-01-08", shipWeekTabForDate("2027-01-08"), "1-4-27");

// Band labels.
eq("label top Tue", bandRangeLabel(rollingWindowDates("2026-12-15").slice(0, 5)), "DEC 15 – 21");
eq("label bottom Tue", bandRangeLabel(rollingWindowDates("2026-12-15").slice(5)), "DEC 22 – 23");
eq("label cross-month", bandRangeLabel(["2026-12-31", "2027-01-01"]), "DEC 31 – JAN 1");

// Week tags + markers (anchor = first column's tab).
const fri = rollingWindowDates("2026-12-18");
const friAnchor = shipWeekTabForDate(fri[0]);
eq("tags Fri", fri.map((d) => weekTagFor(d, friAnchor) ?? null), [
  null, "NEXT WK", "NEXT WK", "NEXT WK", "NEXT WK", "NEXT WK", "WK OF 12/28",
]);
const sat = rollingWindowDates("2026-12-19");
const satAnchor = shipWeekTabForDate(sat[0]);
eq("tags Sat", sat.map((d) => weekTagFor(d, satAnchor) ?? null), [
  null, null, null, null, null, "NEXT WK", "NEXT WK",
]);
const ny = rollingWindowDates("2026-12-30");
eq("tags across year", ny.map((d) => weekTagFor(d, shipWeekTabForDate(ny[0])) ?? null), [
  null, null, null, "NEXT WK", "NEXT WK", "NEXT WK", "NEXT WK",
]);

// Birthdays: birthdaysForColumn unchanged for MON..FRI (Friday absorbs Sat/Sun).
const bdays: Birthday[] = [
  { name: "Mon", month: 12, day: 14 },
  { name: "Wed", month: 12, day: 16 },
  { name: "Fri", month: 12, day: 18 },
  { name: "Sat", month: 12, day: 19 },
  { name: "Sun", month: 12, day: 20 },
  { name: "NextMon", month: 12, day: 21 },
];
const names = (bs: Birthday[]) => bs.map((b) => b.name);
const monday = parseWeekMonday("12-14-26");
eq("birthdaysForColumn MON..FRI", [0, 1, 2, 3, 4].map((i) => names(birthdaysForColumn(bdays, monday, i))), [
  ["Mon"], [], ["Wed"], [], ["Fri", "Sat", "Sun"],
]);
eq("birthdaysForColumn null week", birthdaysForColumn(bdays, null, 0), []);
eq("birthdaysForDate Fri absorbs weekend", names(birthdaysForDate(bdays, "2026-12-18")), ["Fri", "Sat", "Sun"]);
eq("birthdaysForDate Mon", names(birthdaysForDate(bdays, "2026-12-21")), ["NextMon"]);

const failed = results.filter((x) => !x.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`rollingWindow selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
