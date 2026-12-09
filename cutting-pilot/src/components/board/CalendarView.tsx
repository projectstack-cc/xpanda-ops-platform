"use client";
import { useMemo, useState } from "react";
import Modal from "@/components/Modal";
import PhoneMonth, { type PhoneMonthItem } from "@/components/calendar/PhoneMonth";
import { STATUS_VARIANTS } from "./badges";

// jbr-05: invoice_number / load_count are optional — the Job Board passes full BoardJobs (phone day list
// shows "INV n · loads"); the Orders desk passes only the four base fields.
type CalJob = {
  id: string;
  customer: string | null;
  status: string;
  ship_date: string | null;
  invoice_number?: string | null;
  load_count?: number | null;
};

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

function normalizeDate(d: string): string {
  if (d.includes("/")) {
    const p = d.split("/");
    return `${p[2]}-${p[0].padStart(2, "0")}-${p[1].padStart(2, "0")}`;
  }
  return d;
}

// ord-dash-05: `month` + `onMonthChange` make the month controlled (Orders desk drives its fetch from
// it); when absent the calendar keeps its own month state exactly as before (production board).
// `flaggedIds` adds a small warn dot to those jobs; absent → no extra markup.
// jbr-05: below md a phone layout — compact month of 44px day buttons (≤3 dots each) plus the selected
// day's order list. Breakpoint is CSS (md:hidden / hidden md:block, no ids in either tree); md and up is
// unchanged. "+N more" is desktop only. lgx-c-04: the phone markup moved to the shared
// components/calendar/PhoneMonth (same DOM; also used by /v2/logistics' ShipmentCalendar).
export default function CalendarView({
  jobs,
  onSelectJob,
  month: monthProp,
  onMonthChange,
  flaggedIds,
}: {
  jobs: CalJob[];
  onSelectJob: (id: string) => void;
  month?: Date;
  onMonthChange?: (d: Date) => void;
  flaggedIds?: ReadonlySet<string>;
}) {
  const [ownMonth, setOwnMonth] = useState(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), 1);
  });
  const month = monthProp ?? ownMonth;
  const setMonth = (d: Date) => {
    if (monthProp === undefined) setOwnMonth(d);
    onMonthChange?.(d);
  };
  const [dayModal, setDayModal] = useState<string | null>(null);

  const jobsByDate = useMemo(() => {
    const map: Record<string, CalJob[]> = {};
    for (const j of jobs) {
      if (!j.ship_date) continue;
      const d = normalizeDate(j.ship_date);
      (map[d] ??= []).push(j);
    }
    return map;
  }, [jobs]);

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

  const dayJobs = dayModal ? jobsByDate[dayModal] ?? [] : [];

  // jbr-05 phone layout -> components/calendar/PhoneMonth (lgx-c-04, shared with /v2/logistics).
  const phoneDays = useMemo(() => {
    const out: Record<string, PhoneMonthItem[]> = {};
    for (const [d, list] of Object.entries(jobsByDate)) {
      out[d] = list.map((j) => {
        const v = STATUS_VARIANTS[j.status] ?? { label: j.status.replace(/_/g, " "), cls: "border border-[var(--border)] text-[var(--text-hint)]" };
        const loads = j.load_count != null ? `${j.load_count} ${j.load_count === 1 ? "load" : "loads"}` : null;
        const sub = [j.invoice_number ? `INV ${j.invoice_number}` : null, loads].filter(Boolean).join(" · ");
        return {
          id: j.id,
          title: j.customer || "Untitled",
          sub: sub || undefined,
          flagged: flaggedIds?.has(j.id),
          badge: <span className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${v.cls}`}>{v.label}</span>,
        };
      });
    }
    return out;
  }, [jobsByDate, flaggedIds]);

  return (
    <div className="space-y-3">
      {/* ── Phone (below md) ─────────────────────────────────────────── */}
      <div className="md:hidden">
        <PhoneMonth month={month} onMonthChange={setMonth} days={phoneDays} onSelect={onSelectJob} />
      </div>

      {/* ── md and up (unchanged) ─────────────────────────────────────── */}
      <div className="hidden md:block space-y-3">
      <div className="flex items-center justify-center gap-3 py-2">
        <button type="button" onClick={() => setMonth(new Date(year, m - 1, 1))} className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-surface text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer">←</button>
        <h3 className="m-0 text-lg font-bold text-text min-w-[180px] text-center">{MONTHS[m]} {year}</h3>
        <button type="button" onClick={() => setMonth(new Date(year, m + 1, 1))} className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-surface text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer">→</button>
        <button type="button" onClick={() => { const n = new Date(); setMonth(new Date(n.getFullYear(), n.getMonth(), 1)); }} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-surface text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer">Today</button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--card-border)] bg-surface shadow-sm">
      <div className="grid grid-cols-7 border-b border-[var(--line)] bg-[var(--ghost-bg)] text-center text-xs font-semibold text-muted py-2">
        {DOW.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 p-1">
        {cells.map((cell, i) => {
          if (!cell) return <div key={i} className="min-h-[96px] rounded-md bg-[var(--ghost-bg)]" />;
          const isToday = cell.dateStr === todayStr;
          const list = jobsByDate[cell.dateStr] ?? [];
          return (
            <div key={i} className={`min-h-[96px] rounded-md border p-1 ${isToday ? "border-[var(--info-border)] bg-[var(--info-bg)]" : "border-[var(--line)]"}`}>
              <div className={`text-xs font-semibold mb-1 ${isToday ? "text-[var(--info-text)]" : "text-muted"}`}>{cell.day}</div>
              <div className="space-y-1">
                {list.slice(0, 4).map((j) => {
                  const v = STATUS_VARIANTS[j.status] ?? { cls: "border border-[var(--border)] text-[var(--text-hint)]" };
                  return (
                    <button key={j.id} type="button" onClick={() => onSelectJob(j.id)} title={`${j.customer ?? "Untitled"} — ${j.status.replace(/_/g, " ")}${flaggedIds?.has(j.id) ? " — needs attention" : ""}`} className={`block w-full truncate text-left text-[11px] rounded px-1.5 py-0.5 cursor-pointer ${v.cls}`}>
                      {flaggedIds?.has(j.id) && (
                        <span role="img" aria-label="Needs attention" className="inline-block w-1.5 h-1.5 mr-1 align-middle rounded-full bg-[var(--danger-ink)]" />
                      )}
                      {j.customer || "Untitled"}
                    </button>
                  );
                })}
                {list.length > 4 && (
                  <button type="button" onClick={() => setDayModal(cell.dateStr)} className="block w-full text-left text-[11px] text-muted hover:text-text cursor-pointer px-1.5">
                    +{list.length - 4} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      </div>
      </div>

      <Modal isOpen={!!dayModal} onClose={() => setDayModal(null)} title={dayModal ? `Jobs — ${dayModal}` : "Jobs"}>
        <div className="space-y-2">
          {dayJobs.map((j) => (
            <button key={j.id} type="button" onClick={() => { onSelectJob(j.id); setDayModal(null); }} className="flex w-full items-center justify-between rounded-md border border-[var(--line)] px-3 py-2 text-left cursor-pointer hover:bg-[var(--ghost-bg)]">
              <span className="text-sm text-text">{j.customer || "Untitled"}</span>
              <span className="text-xs text-muted">{j.status.replace(/_/g, " ")}</span>
            </button>
          ))}
          {!dayJobs.length && <p className="text-sm text-muted">No jobs this day.</p>}
        </div>
      </Modal>
    </div>
  );
}
