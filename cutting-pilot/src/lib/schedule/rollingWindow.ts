// src/lib/schedule/rollingWindow.ts — sched-roll-01
// Pure date helpers for the Schedule TV's rolling 7-ship-day window. No DB, no clock: callers
// pass the ET calendar date (etNowWallClock().date). All arithmetic is UTC on YYYY-MM-DD, the
// same convention as schedule-ingest.ts, so tabs here are byte-identical to its formatTabName.

function parseDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function fmtDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, days: number): Date {
  const out = new Date(d);
  out.setUTCDate(out.getUTCDate() + days);
  return out;
}

/** 7 weekday dates (YYYY-MM-DD) starting at etToday if it's Mon–Fri, else the next Monday. */
export function rollingWindowDates(etToday: string, count = 7): string[] {
  let d = parseDate(etToday);
  const out: string[] = [];
  while (out.length < count) {
    const dow = d.getUTCDay(); // 0=Sun..6=Sat
    if (dow !== 0 && dow !== 6) out.push(fmtDate(d));
    d = addDays(d, 1);
  }
  return out;
}

/** Ship-week tab ("M-D-YY", the same shape as schedule-ingest's formatTabName) of the Monday on/before a date. */
export function shipWeekTabForDate(date: string): string {
  const d = parseDate(date);
  const dow = d.getUTCDay();
  const monday = addDays(d, dow === 0 ? -6 : 1 - dow);
  const y = monday.getUTCFullYear() % 100;
  return `${monday.getUTCMonth() + 1}-${monday.getUTCDate()}-${String(y).padStart(2, "0")}`;
}

/** Distinct tabs spanned by the window, in date order. */
export function windowWeekTabs(etToday: string): string[] {
  return Array.from(new Set(rollingWindowDates(etToday).map(shipWeekTabForDate)));
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** Band date-range label, upper case: "DEC 31 – JAN 1"; same month → "DEC 22 – 23"; one date → "DEC 22". */
export function bandRangeLabel(dates: string[]): string {
  if (dates.length === 0) return "";
  const first = parseDate(dates[0]);
  const last = parseDate(dates[dates.length - 1]);
  const a = `${MONTHS[first.getUTCMonth()]} ${first.getUTCDate()}`;
  if (dates.length === 1 || dates[0] === dates[dates.length - 1]) return a;
  const sameMonth =
    first.getUTCMonth() === last.getUTCMonth() && first.getUTCFullYear() === last.getUTCFullYear();
  return sameMonth ? `${a} – ${last.getUTCDate()}` : `${a} – ${MONTHS[last.getUTCMonth()]} ${last.getUTCDate()}`;
}

/** Column week tag vs the window's first ship week: none (same week), "NEXT WK" (+1), else "WK OF M/D". */
export function weekTagFor(date: string, anchorTab: string): string | undefined {
  const tab = shipWeekTabForDate(date);
  if (tab === anchorTab) return undefined;
  const [mo, da, yr] = anchorTab.split("-").map(Number);
  const anchorMonday = new Date(Date.UTC(2000 + yr, mo - 1, da));
  const nextTab = shipWeekTabForDate(fmtDate(addDays(anchorMonday, 7)));
  if (tab === nextTab) return "NEXT WK";
  const [tm, td] = tab.split("-");
  return `WK OF ${tm}/${td}`;
}
