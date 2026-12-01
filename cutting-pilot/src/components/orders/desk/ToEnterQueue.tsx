"use client";
// src/components/orders/desk/ToEnterQueue.tsx — ord-dash-06
// "To enter" queue for /v2/orders/desk: invoices on the schedule sheet (this + next week's tabs, via
// the 10-minute schedule poll) with no job on the platform yet — the desk API's `to_enter`, one row
// per invoice. Full width under the KPI row. Header shows the sheet's freshness from
// `sheet_synced_at` (relative, absolute ET in the title); older than 30 min → a warn line, because the
// queue may be stale. Row actions: "+ New order" (invoice prefilled, nothing else — Steve's choice)
// and "Upload slips" (the batch panel). A create anywhere on the desk refetches, and the queue drops
// the invoice as soon as a job has it. Phone: stacked cards; md+: a compact table.
import { forwardRef, useEffect, useState } from "react";
import { CircleCheck, FileStack, Plus, TriangleAlert } from "lucide-react";
import type { ToEnterItem } from "@/types/ordersDesk";
import { etDateKey, formatEtClock, formatEtDateTime, parseStoredUtc } from "@/lib/etDateTime";
import { shipDayLabel } from "@/lib/logistics/toLoadSheet";
import { addDaysEt } from "@/lib/orders/desk";

interface ToEnterQueueProps {
  items: ToEnterItem[];
  syncedAt: string | null;
  today: string;                       // ET YYYY-MM-DD
  onNewOrder: (invoice: string) => void;
  onUploadSlips: () => void;
}

export const STALE_SYNC_MINUTES = 30;
const CARD = "bg-surface border border-[var(--card-border)] rounded";
const ACTION_BTN =
  "shrink-0 min-h-[44px] px-3 inline-flex items-center gap-1 rounded-md border border-[var(--input-border)] text-xs font-semibold text-text cursor-pointer hover:bg-[var(--ghost-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const WARN_CHIP =
  "inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]";
const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");

/** "just now" · "4 min ago" · "3 h ago" · "2 days ago". */
export function relativeAgo(ms: number, nowMs: number): string {
  const min = Math.max(0, Math.floor((nowMs - ms) / 60000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

/** Time on the sheet: whole hours under 24 h ("<1 h", "5 h"), otherwise whole days ("2 days"). */
export function onSheetFor(firstSeenMs: number | null, nowMs: number): string {
  if (firstSeenMs == null) return "—";
  const h = Math.max(0, Math.floor((nowMs - firstSeenMs) / 3600000));
  if (h < 1) return "<1 h";
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? "day" : "days"}`;
}

function SyncStatus({ syncedAt, nowMs, today }: { syncedAt: string | null; nowMs: number; today: string }) {
  const ms = parseStoredUtc(syncedAt);
  if (ms == null) {
    return (
      <span role="status" className={WARN_CHIP}>
        <TriangleAlert size={14} aria-hidden="true" /> Schedule sync has never run
      </span>
    );
  }
  const abs = formatEtDateTime(syncedAt, { weekday: true });
  const stale = nowMs - ms > STALE_SYNC_MINUTES * 60000;
  if (stale) {
    const when = etDateKey(syncedAt) === today ? formatEtClock(syncedAt) : formatEtDateTime(syncedAt);
    return (
      <span role="status" title={`Last synced ${abs} ET (${relativeAgo(ms, nowMs)})`} className={WARN_CHIP}>
        <TriangleAlert size={14} aria-hidden="true" /> Schedule sync hasn&apos;t run since {when}
      </span>
    );
  }
  return (
    <span title={`Last synced ${abs} ET`} className="text-xs text-muted">
      Synced {relativeAgo(ms, nowMs)}
    </span>
  );
}

const ToEnterQueue = forwardRef<HTMLElement, ToEnterQueueProps>(function ToEnterQueue(
  { items, syncedAt, today, onNewOrder, onUploadSlips },
  ref
) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  const tomorrow = addDaysEt(today, 1);
  const urgent = (it: ToEnterItem) => it.ship_date <= tomorrow; // today / tomorrow (yesterday's rows too)
  const syncMs = parseStoredUtc(syncedAt);

  if (items.length === 0) {
    return (
      <section ref={ref} aria-label="To enter" className={`${CARD} scroll-mt-4 px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1`}>
        <span className="inline-flex items-center gap-2 text-sm text-text">
          <CircleCheck size={16} className="text-[var(--success-ink)] shrink-0" aria-hidden="true" />
          Everything on the schedule is entered
        </span>
        {syncMs != null && nowMs - syncMs <= STALE_SYNC_MINUTES * 60000 ? (
          <span className="text-xs text-muted" title={`Last synced ${formatEtDateTime(syncedAt, { weekday: true })} ET`}>
            · synced {relativeAgo(syncMs, nowMs)}
          </span>
        ) : (
          <SyncStatus syncedAt={syncedAt} nowMs={nowMs} today={today} />
        )}
      </section>
    );
  }

  const days = (it: ToEnterItem) => it.days.map(shipDayLabel).join(" + ");
  const loads = (it: ToEnterItem) => (it.load_count == null ? "—" : `${fmtInt(it.load_count)} ${it.load_count === 1 ? "load" : "loads"}`);
  const bdft = (it: ToEnterItem) => (it.total_bdft == null ? "—" : `${fmtInt(it.total_bdft)} bdft`);
  const onSheet = (it: ToEnterItem) => onSheetFor(parseStoredUtc(it.first_seen_at), nowMs);
  const statusChip = (it: ToEnterItem) =>
    it.sheet_status ? (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-[var(--ghost-bg)] text-muted border border-[var(--border)]">
        {it.sheet_status}
      </span>
    ) : null;
  const onSheetText = (it: ToEnterItem) => (
    <span
      className={urgent(it) ? `${WARN_CHIP} font-mono tabular-nums` : "font-mono tabular-nums text-muted"}
      title={`First on the sheet ${formatEtDateTime(it.first_seen_at, { weekday: true }) ?? "—"} ET`}
    >
      On sheet {onSheet(it)}
      {urgent(it) && <span className="sr-only"> — ships {it.ship_date === today ? "today" : it.ship_date < today ? "already" : "tomorrow"}</span>}
    </span>
  );
  const actions = (it: ToEnterItem) => (
    <>
      <button type="button" onClick={() => onNewOrder(it.invoice_number)} aria-label={`New order for invoice ${it.invoice_number}`} className={ACTION_BTN}>
        <Plus size={14} aria-hidden="true" />
        New order
      </button>
      <button type="button" onClick={onUploadSlips} aria-label={`Upload slips (invoice ${it.invoice_number})`} className={ACTION_BTN}>
        <FileStack size={14} aria-hidden="true" />
        Upload slips
      </button>
    </>
  );

  return (
    <section ref={ref} aria-labelledby="desk-to-enter-title" className={`${CARD} scroll-mt-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--card-border)]">
        <div className="flex items-center gap-2 min-w-0">
          <h2 id="desk-to-enter-title" className="text-sm font-bold text-text">
            To enter — on the schedule, not on the platform
          </h2>
          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold font-mono tabular-nums bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]">
            {items.length}
          </span>
        </div>
        <SyncStatus syncedAt={syncedAt} nowMs={nowMs} today={today} />
      </div>

      {/* md+: compact table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-muted border-b border-[var(--card-border)]">
              <th scope="col" className="px-4 py-2 font-semibold">Ship</th>
              <th scope="col" className="px-2 py-2 font-semibold">Invoice</th>
              <th scope="col" className="px-2 py-2 font-semibold">Customer</th>
              <th scope="col" className="px-2 py-2 font-semibold text-right">Loads</th>
              <th scope="col" className="px-2 py-2 font-semibold">Carrier</th>
              <th scope="col" className="px-2 py-2 font-semibold">Delivery</th>
              <th scope="col" className="px-2 py-2 font-semibold text-right">Bdft</th>
              <th scope="col" className="px-2 py-2 font-semibold">Sheet</th>
              <th scope="col" className="px-2 py-2 font-semibold">On sheet</th>
              <th scope="col" className="px-4 py-2 font-semibold"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--card-border)]">
            {items.map((it) => (
              <tr key={it.invoice_number} className="align-middle">
                <td className="px-4 py-1.5 font-mono tabular-nums text-xs text-text whitespace-nowrap">{days(it)}</td>
                <td className="px-2 py-1.5 font-mono tabular-nums font-semibold text-text whitespace-nowrap">#{it.invoice_number}</td>
                <td className="px-2 py-1.5 text-text max-w-[16rem] truncate">{it.customer || "No customer"}</td>
                <td className="px-2 py-1.5 font-mono tabular-nums text-xs text-muted text-right whitespace-nowrap">{loads(it)}</td>
                <td className="px-2 py-1.5 text-xs text-muted max-w-[10rem] truncate">{it.carrier || "—"}</td>
                <td className="px-2 py-1.5 font-mono tabular-nums text-xs text-muted whitespace-nowrap">{it.delivery_time || "—"}</td>
                <td className="px-2 py-1.5 font-mono tabular-nums text-xs text-muted text-right whitespace-nowrap">{bdft(it)}</td>
                <td className="px-2 py-1.5">{statusChip(it)}</td>
                <td className="px-2 py-1.5 text-xs whitespace-nowrap">{onSheetText(it)}</td>
                <td className="px-4 py-1.5">
                  <div className="flex justify-end gap-2">{actions(it)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phone: stacked cards */}
      <ul className="md:hidden divide-y divide-[var(--card-border)]">
        {items.map((it) => (
          <li key={it.invoice_number} className="px-4 py-3 space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="font-mono tabular-nums text-sm font-semibold text-text">#{it.invoice_number}</span>
              <span className="text-sm text-text truncate max-w-full">{it.customer || "No customer"}</span>
              {statusChip(it)}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted font-mono tabular-nums">
              <span className="text-text">Ship {days(it)}</span>
              <span>{loads(it)}</span>
              <span>{bdft(it)}</span>
              {it.delivery_time && <span>{it.delivery_time}</span>}
              {it.carrier && <span className="font-sans">{it.carrier}</span>}
            </div>
            <div className="text-xs">{onSheetText(it)}</div>
            <div className="flex flex-wrap gap-2">{actions(it)}</div>
          </li>
        ))}
      </ul>
    </section>
  );
});

export default ToEnterQueue;
