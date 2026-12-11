// src/components/schedule/birthdays.ts
// Per-column birthday matching for the schedule board. All date math is UTC to match the
// Monday-anchored ship-week tab (M-D-YY) from schedule-ingest.ts and avoid TZ drift.
import type { Birthday } from "@/types/schedule";

// Monday of the week from the "M-D-YY" tab (same shape as parseTabName in schedule-ingest.ts).
export function parseWeekMonday(tab: string | undefined | null): Date | null {
  const m = tab?.match(/^(\d{1,2})-(\d{1,2})-(\d{2})$/);
  if (!m) return null;
  const [, mo, da, yr] = m;
  return new Date(Date.UTC(2000 + Number(yr), Number(mo) - 1, Number(da)));
}

// sched-roll-01: birthdays for one calendar date (YYYY-MM-DD). The board never renders weekend
// columns and the plant doesn't ship weekends, so a FRIDAY date additionally absorbs that
// Saturday (+1) and Sunday (+2). Keyed on the date's own weekday, so the TV's rolling window
// (whose Friday can sit in any column) gets the same rule as the desk's calendar weeks.
export function birthdaysForDate(all: Birthday[], date: string): Birthday[] {
  const [y, mo, da] = date.split("-").map(Number);
  const base = new Date(Date.UTC(y, (mo || 1) - 1, da || 1));
  const offsets = base.getUTCDay() === 5 ? [0, 1, 2] : [0];
  const wanted = new Set<string>();
  for (const off of offsets) {
    const d = new Date(base);
    d.setUTCDate(d.getUTCDate() + off);
    wanted.add(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`);
  }
  return all.filter((b) => wanted.has(`${b.month}-${b.day}`));
}

// dayIndex: MON=0 .. FRI=4 within the week starting weekMonday (desk + fallback TV bands).
// Same output as before sched-roll-01: delegates to birthdaysForDate, whose Friday rule matches
// the old FRIDAY (+4) → Sat (+5) / Sun (+6) absorption.
export function birthdaysForColumn(
  all: Birthday[],
  weekMonday: Date | null,
  dayIndex: number
): Birthday[] {
  if (!weekMonday) return [];
  const d = new Date(weekMonday);
  d.setUTCDate(d.getUTCDate() + dayIndex);
  const ymd = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  return birthdaysForDate(all, ymd);
}
