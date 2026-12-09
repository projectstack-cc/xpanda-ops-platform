"use client";
// src/app/logistics/ShipmentCalendar.tsx
// Monthly interactive calendar view for outbound shipments.
// Tokenized per xpanda-ops-agents.md §9b with responsive 7-day grid,
// month navigation, today highlight and status-coded shipment pills.
// lgx-c-04: a pill is a <button> that opens the shipment side panel (onOpen, the same function the
// list rows use -- logistics has no unsaved-changes guard, so it's a direct open); the calendar's own
// preview popup (and its BOL buttons, now in the panel) is gone. Below md it renders the shared phone
// month (components/calendar/PhoneMonth, the Job Board's jbr-05 layout); md+ is unchanged.
import { useState, useMemo } from "react";
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon } from "lucide-react";
import type { ShipmentListItem } from "@/components/logistics/types";
import { StatusBadge } from "@/components/logistics/ShipmentRow";
import PhoneMonth, { type PhoneMonthItem } from "@/components/calendar/PhoneMonth";

interface ShipmentCalendarProps {
  shipments: ShipmentListItem[];
  onOpen: (shipment: ShipmentListItem) => void;
  onFilterDate?: (dateStr: string) => void;
}

const BOL_OK = (
  <span className="shrink-0 text-[10px] font-bold text-emerald-600 dark:text-emerald-400" title="BOL Available">
    BOL✓
  </span>
);
const loadsTag = (s: ShipmentListItem) =>
  s.day_loads ? `L${s.day_loads.map((n) => String(n).padStart(2, "0")).join(", L")}` : null;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STATUS_PILL_STYLES: Record<string, { bg: string; text: string; border: string }> = {
  not_started: { bg: "bg-[var(--ghost-bg)]", text: "text-[var(--text-hint)]", border: "border-[var(--border)]" },
  in_production: { bg: "bg-[var(--info-bg)]", text: "text-[var(--info-text)]", border: "border-[var(--info-border)]" },
  ready_to_ship: { bg: "bg-[var(--info-bg)]", text: "text-[var(--info-text)]", border: "border-[var(--info-border)]" },
  loading: { bg: "bg-[var(--warn-bg)]", text: "text-[var(--warn-text)]", border: "border-[var(--warn-border)]" },
  loaded: { bg: "bg-[var(--warn-bg)]", text: "text-[var(--warn-text)]", border: "border-[var(--warn-border)]" },
  in_transit: { bg: "bg-[var(--success-bg)]", text: "text-[var(--success-text)]", border: "border-transparent" },
  delivered: { bg: "bg-[var(--ghost-bg)]", text: "text-[var(--text-muted)]", border: "border-[var(--border)]" },
  cancelled: { bg: "bg-[var(--danger-bg)]", text: "text-[var(--danger-text)]", border: "border-transparent" },
  scheduled: { bg: "bg-[var(--ghost-bg)]", text: "text-[var(--text-hint)]", border: "border-[var(--border)]" },
  awaiting: { bg: "bg-[var(--ghost-bg)]", text: "text-[var(--text-hint)]", border: "border-[var(--border)]" },
};

export default function ShipmentCalendar({
  shipments,
  onOpen,
  onFilterDate,
}: ShipmentCalendarProps) {
  const [activeMonth, setActiveMonth] = useState<Date>(() => {
    // Default to current date
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const year = activeMonth.getFullYear();
  const month = activeMonth.getMonth();

  const monthLabel = useMemo(() => {
    return activeMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }, [activeMonth]);

  const todayStr = useMemo(() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  }, []);

  // Map shipments by YYYY-MM-DD
  const shipmentsByDate = useMemo(() => {
    const map = new Map<string, ShipmentListItem[]>();
    for (const s of shipments) {
      // split-days-02: a split order's entries land on each load's own day.
      const day = s.day_date ?? s.ship_date;
      if (!day) continue;
      const list = map.get(day) ?? [];
      list.push(s);
      map.set(day, list);
    }
    return map;
  }, [shipments]);

  // Calendar cells
  const cells = useMemo(() => {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startDow = firstDay.getDay(); // 0 = Sun
    const totalDays = lastDay.getDate();
    const totalCells = Math.ceil((startDow + totalDays) / 7) * 7;

    const list: Array<{ dayNum: number | null; dateStr: string | null; isToday: boolean; isWeekend: boolean }> = [];
    let dayCounter = 1;

    for (let i = 0; i < totalCells; i++) {
      const isWeekend = i % 7 === 0 || i % 7 === 6;
      if (i < startDow || dayCounter > totalDays) {
        list.push({ dayNum: null, dateStr: null, isToday: false, isWeekend });
      } else {
        const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(dayCounter).padStart(2, "0")}`;
        list.push({
          dayNum: dayCounter,
          dateStr,
          isToday: dateStr === todayStr,
          isWeekend,
        });
        dayCounter++;
      }
    }
    return list;
  }, [year, month, todayStr]);

  // lgx-c-04: phone day lists -- customer, "INV n · L01, L02", status pill + BOL✓.
  const phoneDays = useMemo(() => {
    const out: Record<string, PhoneMonthItem[]> = {};
    shipmentsByDate.forEach((list, day) => {
      out[day] = list.map((s) => ({
        id: s.entry_key ?? s.id,
        title: s.customer || "Unknown",
        sub: [s.invoice_number ? `INV ${s.invoice_number}` : null, loadsTag(s)].filter(Boolean).join(" · ") || undefined,
        badge: (
          <span className="shrink-0 inline-flex items-center gap-1.5">
            <StatusBadge status={s.status} />
            {(Number(s.bol_count || 0) > 0 || Boolean(s.bol_number)) && BOL_OK}
          </span>
        ),
      }));
    });
    return out;
  }, [shipmentsByDate]);
  const openById = (id: string) => {
    const s = shipments.find((x) => (x.entry_key ?? x.id) === id);
    if (s) onOpen(s);
  };

  function prevMonth() {
    setActiveMonth(new Date(year, month - 1, 1));
  }

  function nextMonth() {
    setActiveMonth(new Date(year, month + 1, 1));
  }

  function goToday() {
    const d = new Date();
    setActiveMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  }

  return (
    <div>
      {/* lgx-c-04: phone (below md) */}
      <div className="md:hidden">
        <PhoneMonth
          month={activeMonth}
          onMonthChange={setActiveMonth}
          days={phoneDays}
          onSelect={openById}
          noun={["shipment", "shipments"]}
          emptyText="No shipments this day."
          legend="Dots = shipments that day"
        />
      </div>

    <div className="hidden md:block space-y-3">
      {/* Month Navigation Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={prevMonth}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-surface text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer"
            aria-label="Previous month"
          >
            <ChevronLeft size={18} />
          </button>
          <h2 className="text-base font-bold text-text min-w-[160px] text-center">{monthLabel}</h2>
          <button
            type="button"
            onClick={nextMonth}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-surface text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer"
            aria-label="Next month"
          >
            <ChevronRight size={18} />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-surface text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer ml-1"
          >
            <CalendarIcon size={14} className="text-muted" />
            Today
          </button>
        </div>

        <div className="text-xs text-muted">
          Showing outbound shipments for {monthLabel}
        </div>
      </div>

      {/* Calendar Grid Container */}
      <div className="overflow-hidden rounded-xl border border-[var(--card-border)] bg-surface shadow-sm">
        {/* Days of week header */}
        <div className="grid grid-cols-7 border-b border-[var(--line)] bg-[var(--ghost-bg)] text-center text-xs font-semibold text-muted py-2">
          {WEEKDAYS.map((wd) => (
            <div key={wd}>{wd}</div>
          ))}
        </div>

        {/* Day Cells Grid */}
        <div className="grid grid-cols-7 divide-x divide-y divide-[var(--line)]">
          {cells.map((cell, idx) => {
            if (!cell.dayNum || !cell.dateStr) {
              return (
                <div
                  key={`empty-${idx}`}
                  className={`min-h-[110px] p-2 bg-[var(--ghost-bg)]/40 ${cell.isWeekend ? "bg-[var(--ghost-bg)]/60" : ""}`}
                />
              );
            }

            const dayShipments = shipmentsByDate.get(cell.dateStr) ?? [];
            const maxVisible = 3;
            const overflow = dayShipments.length - maxVisible;

            return (
              <div
                key={cell.dateStr}
                className={`min-h-[110px] p-2 flex flex-col gap-1 transition-colors ${
                  cell.isToday ? "bg-[var(--info-bg)]/15 font-semibold" : ""
                } ${cell.isWeekend ? "bg-[var(--ghost-bg)]/20" : "bg-surface"}`}
              >
                {/* Date header in cell */}
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center justify-center text-xs w-6 h-6 rounded-full tabular-nums ${
                      cell.isToday
                        ? "bg-[var(--brand)] text-white font-bold"
                        : "text-muted font-medium"
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  {dayShipments.length > 0 && (
                    <span className="text-[10px] text-muted tabular-nums">
                      {dayShipments.length} {dayShipments.length === 1 ? "shipment" : "shipments"}
                    </span>
                  )}
                </div>

                {/* Shipment Pills */}
                <div className="flex-1 flex flex-col gap-1 mt-0.5">
                  {dayShipments.slice(0, maxVisible).map((s) => {
                    const st = STATUS_PILL_STYLES[s.status] ?? STATUS_PILL_STYLES.awaiting;
                    const hasBol = Number(s.bol_count || 0) > 0 || Boolean(s.bol_number);
                    const titleText =
                      `${s.customer || "Unknown"} · INV# ${s.invoice_number || "—"} · ${s.status}` +
                      (s.day_loads ? ` · ${loadsTag(s)}` : "");

                    return (
                      <button
                        type="button"
                        key={s.entry_key ?? s.id}
                        onClick={() => onOpen(s)}
                        title={titleText}
                        className={`w-full text-left text-[11px] leading-tight px-1.5 py-1 rounded border ${st.bg} ${st.text} ${st.border} flex items-center justify-between gap-1 cursor-pointer hover:shadow-xs hover:brightness-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]`}
                      >
                        <div className="truncate font-medium">
                          {s.invoice_number ? `INV# ${s.invoice_number}` : s.customer || "Shipment"}
                        </div>
                        {hasBol && BOL_OK}
                      </button>
                    );
                  })}

                  {overflow > 0 && (
                    <button
                      type="button"
                      onClick={() => onFilterDate && onFilterDate(cell.dateStr!)}
                      className="text-[10px] font-semibold text-[var(--brand)] hover:underline text-left py-0.5"
                    >
                      +{overflow} more
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

    </div>
    </div>
  );
}
