// src/components/schedule/RollingBand.tsx — sched-roll-01 (TV only)
// One band of the Schedule TV's rolling 7-ship-day window: a date-range label strip + one
// DayColumn per date. Unlike WeekBand (calendar Mon–Fri, used by the desk), the columns are
// whatever weekday dates the server's window hands us, so a band can span two ship weeks. The
// first column of each new ship week gets a thicker neutral divider, and every column past the
// window's first week carries a "NEXT WK" / "WK OF M/D" tag. The desk never renders this.
import type { Birthday, ScheduleDayGroup } from "@/types/schedule";
import DayColumn from "./DayColumn";
import { birthdaysForDate } from "./birthdays";
import { holidayFor } from "./holiday";
import { weekTotals } from "./bandTotals";
import { bandRangeLabel, shipWeekTabForDate, weekTagFor } from "@/lib/schedule/rollingWindow";

interface RollingBandProps {
  dates: string[];
  dayGroups: ScheduleDayGroup[];
  birthdays: Birthday[];
  /** shipWeekTabForDate of the window's FIRST date — the week tags are relative to it. */
  anchorTab: string;
  /** Last date of the band before this one, so the bottom band's first column can mark a week change. */
  prevDate?: string;
  aside?: React.ReactNode;
  /** sched-xmas-01: holiday season → each column gets its HOLIDAY_DAYS card (if any). */
  holidayTheme?: boolean;
}

const DAY_NAMES = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"] as const;

// Upper-case full weekday name (the shape DayColumn expects) for a YYYY-MM-DD calendar date.
function dayNameFor(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return DAY_NAMES[new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay()];
}

export default function RollingBand({ dates, dayGroups, birthdays, anchorTab, prevDate, aside, holidayTheme }: RollingBandProps) {
  const byDate = new Map(dayGroups.filter((g) => g.ship_date).map((g) => [g.ship_date as string, g]));
  const bandGroups = dates.map((d) => byDate.get(d)).filter((g): g is ScheduleDayGroup => !!g);
  // Totals cover exactly this band's dates (same job-id chunk dedupe, within the band).
  const { bdft, chunks } = weekTotals(bandGroups);
  const range = bandRangeLabel(dates);

  const dayColumns = dates.map((date, i) => {
    const group = byDate.get(date);
    const prev = i === 0 ? prevDate : dates[i - 1];
    return (
      <DayColumn
        key={date}
        dayOfWeek={dayNameFor(date)}
        shipDate={date}
        rows={group?.rows ?? []}
        birthdays={birthdaysForDate(birthdays, date)}
        weekTag={weekTagFor(date, anchorTab)}
        weekStart={!!prev && shipWeekTabForDate(prev) !== shipWeekTabForDate(date)}
        holiday={holidayTheme ? holidayFor(date) : undefined}
      />
    );
  });

  const header = (
    <h2 className="shrink-0 flex items-center justify-between gap-2 px-2 py-0.5 border-b border-[var(--line)] bg-[var(--surface-2)] text-[clamp(0.625rem,0.85vh,0.75rem)] font-semibold uppercase tracking-wide text-muted">
      <span>{range}</span>
      <span className="flex items-center gap-2 font-mono tabular-nums normal-case">
        <span title={`Total board feet, ${range}`}>{Math.round(bdft).toLocaleString()} bdft</span>
        <span aria-hidden="true">·</span>
        <span title={`Total holey-board chunks required, ${range}`}>{chunks.toLocaleString()} chunks</span>
      </span>
    </h2>
  );

  if (aside) {
    // Same layout as WeekBand's TV aside branch: [label strip + days] col-span-2 | aside col-span-3.
    return (
      <section className="flex-1 min-h-0 grid grid-cols-5 grid-rows-1 gap-px bg-[var(--line)]">
        <div className="col-span-2 min-h-0 min-w-0 flex flex-col">
          {header}
          <div className="flex-1 min-h-0 grid grid-cols-2 grid-rows-1 gap-px bg-[var(--line)]">{dayColumns}</div>
        </div>
        <div className="col-span-3 min-h-0 min-w-0 flex flex-col">{aside}</div>
      </section>
    );
  }

  return (
    <section className="flex-1 min-h-0 flex flex-col">
      {header}
      <div className="flex-1 min-h-0 grid grid-cols-5 gap-px bg-[var(--line)]">{dayColumns}</div>
    </section>
  );
}
