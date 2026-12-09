"use client";
// src/components/calendar/PhoneMonth.tsx
// lgx-c-04 — the phone (below md) month calendar, pulled out of the Job Board's CalendarView (jbr-05)
// so /v2/logistics' ShipmentCalendar shares it. A compact month of 44px day buttons (up to 3 dots
// each, today outlined, selected day filled) plus the selected day's list. The selected day is
// component state only: a tap pins it for that month; otherwise it is today when shown, else the
// month's first day with items, else the 1st. The caller wraps it in its own `md:hidden`.
// `noun` / `emptyText` / `legend` only change wording (defaults = the Job Board's).
import { useState, type ReactNode } from "react";

export type PhoneMonthItem = { id: string; title: string; sub?: string; badge?: ReactNode; flagged?: boolean };

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DOW_1 = ["S","M","T","W","T","F","S"];

/** "Tuesday, Dec 8" from YYYY-MM-DD (local parts). */
function dayLabel(dateStr: string): string {
  const [y, mo, d] = dateStr.split("-").map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

export default function PhoneMonth({
  month,
  onMonthChange,
  days,
  onSelect,
  noun = ["order", "orders"],
  emptyText = "No orders ship this day.",
  legend = "Dots = orders shipping that day",
}: {
  month: Date;
  onMonthChange: (d: Date) => void;
  /** Items per YYYY-MM-DD. */
  days: Record<string, PhoneMonthItem[]>;
  onSelect: (id: string) => void;
  noun?: [string, string];
  emptyText?: string;
  legend?: string;
}) {
  const nounOf = (n: number) => `${n} ${n === 1 ? noun[0] : noun[1]}`;
  const year = month.getFullYear();
  const m = month.getMonth();
  const startDow = new Date(year, m, 1).getDay();
  const totalDays = new Date(year, m + 1, 0).getDate();
  const totalCells = Math.ceil((startDow + totalDays) / 7) * 7;

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  const cells: ({ day: number; dateStr: string } | null)[] = [];
  let dayNum = 1;
  for (let i = 0; i < totalCells; i++) {
    if (i < startDow || dayNum > totalDays) {
      cells.push(null);
    } else {
      cells.push({ day: dayNum, dateStr: `${year}-${String(m + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}` });
      dayNum++;
    }
  }

  // Derived each render so it follows the month and late-arriving items.
  const monthKey = `${year}-${String(m + 1).padStart(2, "0")}`;
  const [pick, setPick] = useState<string | null>(null);
  let selected: string;
  if (pick && pick.startsWith(`${monthKey}-`)) selected = pick;
  else if (todayStr.startsWith(`${monthKey}-`)) selected = todayStr;
  else selected = cells.find((c) => c && (days[c.dateStr]?.length ?? 0) > 0)?.dateStr ?? `${monthKey}-01`;
  const selectedItems = days[selected] ?? [];
  const goMonth = (d: Date) => {
    setPick(null);
    onMonthChange(d);
  };

  const phoneBtn =
    "inline-flex items-center justify-center min-w-[44px] h-11 rounded-lg border border-[var(--border)] bg-surface text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer";

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label="Previous month" onClick={() => goMonth(new Date(year, m - 1, 1))} className={phoneBtn}>‹</button>
        <h3 className="m-0 flex-1 text-base font-bold text-text text-center">{MONTHS[m]} {year}</h3>
        <button type="button" aria-label="Next month" onClick={() => goMonth(new Date(year, m + 1, 1))} className={phoneBtn}>›</button>
        <button type="button" onClick={() => { const n = new Date(); goMonth(new Date(n.getFullYear(), n.getMonth(), 1)); }} className={`${phoneBtn} px-3 text-xs font-semibold`}>Today</button>
      </div>

      <div className="rounded-xl border border-[var(--card-border)] bg-surface shadow-sm p-2">
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted pb-1" aria-hidden="true">
          {DOW_1.map((d, i) => (
            <div key={i}>{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell, i) => {
            if (!cell) return <div key={i} className="h-11" />;
            const n = days[cell.dateStr]?.length ?? 0;
            const isSel = cell.dateStr === selected;
            const isToday = cell.dateStr === todayStr;
            return (
              <button
                key={i}
                type="button"
                aria-label={`${dayLabel(cell.dateStr)}: ${nounOf(n)}`}
                aria-pressed={isSel}
                onClick={() => setPick(cell.dateStr)}
                className={`flex flex-col items-center justify-center gap-0.5 min-w-[44px] h-11 rounded-lg cursor-pointer border-2 ${
                  isSel ? "bg-[var(--primary-bg)] text-[var(--primary-text)]" : "text-text hover:bg-[var(--ghost-bg)]"
                } ${isToday ? "border-[var(--info-border)]" : "border-transparent"}`}
              >
                <span className="text-sm font-semibold leading-none">{cell.day}</span>
                <span className="flex h-1.5 gap-0.5" aria-hidden="true">
                  {Array.from({ length: Math.min(n, 3) }, (_, k) => (
                    <span key={k} className={`w-1.5 h-1.5 rounded-full bg-current ${isSel ? "" : "opacity-60"}`} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <p className="m-0 pt-2 text-[11px] text-muted text-center">{legend}</p>
      </div>

      <div className="rounded-xl border border-[var(--card-border)] bg-surface shadow-sm">
        <h4 className="m-0 px-3 py-2 border-b border-[var(--line)] text-sm font-semibold text-text">
          {dayLabel(selected)} · {nounOf(selectedItems.length)}
        </h4>
        {selectedItems.length === 0 ? (
          <p className="m-0 px-3 py-4 text-sm text-muted">{emptyText}</p>
        ) : (
          <ul className="m-0 p-0 list-none divide-y divide-[var(--line)]">
            {selectedItems.map((it) => (
              <li key={it.id}>
                <button type="button" onClick={() => onSelect(it.id)} className="flex w-full min-h-[44px] items-center gap-2 px-3 py-2 text-left cursor-pointer hover:bg-[var(--ghost-bg)]">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 min-w-0">
                      {it.flagged && <span role="img" aria-label="Needs attention" className="shrink-0 inline-block w-1.5 h-1.5 rounded-full bg-[var(--danger-ink)]" />}
                      <span className="truncate text-sm text-text">{it.title}</span>
                    </span>
                    {it.sub && <span className="block truncate text-xs text-muted">{it.sub}</span>}
                  </span>
                  {it.badge}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
