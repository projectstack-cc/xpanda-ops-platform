"use client";
// src/components/orders/desk/AttentionPanel.tsx — ord-dash-02
// "Needs attention" for /v2/orders/desk: the desk API's attention[] grouped by rule (RULE_ORDER,
// empty groups hidden). A job item opens the read-only OrderDetailModal (onOpenJob); a schedule gap
// has no job, so it offers "+ New order" with its invoice # prefilled (onNewOrder). All clear → a
// designed empty state. Labels live in lib/orders/deskLabels.ts (shared with ord-dash-03).
// ord-dash-05: "Ship date/time changed" items get a sibling **Seen** button (only when canAck =
// admin or logistics.dashboard edit — the ack route's gate). It POSTs the shared
// /v2/api/orders/:id/load-times/ack (the same ack as the v2 logistics "Time changed" badge), then
// onChanged() refetches the desk; a failure shows the server error under the item and keeps it.
import { forwardRef, useState } from "react";
import { Check, CircleCheck, ChevronRight, Plus } from "lucide-react";
import type { AttentionItem, AttentionRule } from "@/types/ordersDesk";
import { RULE_LABELS, RULE_ORDER, deskShipDay, ruleDetail } from "@/lib/orders/deskLabels";

interface AttentionPanelProps {
  items: AttentionItem[];
  onOpenJob: (jobId: string) => void;
  onNewOrder: (invoice: string) => void;
  canAck: boolean;
  onChanged: () => Promise<void> | void;
}

type AckState = { pending: Set<string>; errors: Record<string, string> };

const CARD = "bg-surface border border-[var(--card-border)] rounded";

function ItemText({ item }: { item: AttentionItem }) {
  const detail = ruleDetail(item.rule, item.detail);
  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline gap-2 min-w-0">
        <span className="font-mono tabular-nums text-sm font-semibold text-text shrink-0">
          {item.invoice_number ? `#${item.invoice_number}` : "No invoice #"}
        </span>
        <span className="text-sm text-text truncate">{item.customer || "No customer"}</span>
      </span>
      <span className="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-xs text-muted">
        <span className="font-mono tabular-nums">Ship {deskShipDay(item.ship_date)}</span>
        {detail && <span className="font-mono tabular-nums">{detail}</span>}
      </span>
    </span>
  );
}

const AttentionPanel = forwardRef<HTMLElement, AttentionPanelProps>(function AttentionPanel(
  { items, onOpenJob, onNewOrder, canAck, onChanged },
  ref
) {
  const [ack, setAck] = useState<AckState>({ pending: new Set(), errors: {} });

  async function markSeen(jobId: string) {
    setAck((s) => {
      const errors = { ...s.errors };
      delete errors[jobId];
      return { pending: new Set(s.pending).add(jobId), errors };
    });
    let error: string | null = null;
    try {
      const res = await fetch(`/v2/api/orders/${encodeURIComponent(jobId)}/load-times/ack`, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) error = body?.error || `Couldn't mark it seen (HTTP ${res.status}).`;
    } catch (e: any) {
      error = `Network error: ${String(e?.message || e)}`;
    }
    if (!error) await onChanged();
    setAck((s) => {
      const pending = new Set(s.pending);
      pending.delete(jobId);
      return { pending, errors: error ? { ...s.errors, [jobId]: error } : s.errors };
    });
  }

  const groups = RULE_ORDER.map((rule) => ({ rule, rows: items.filter((i) => i.rule === rule) })).filter(
    (g) => g.rows.length > 0
  );
  const orderCount =
    new Set(items.filter((i) => i.job_id).map((i) => i.job_id)).size + items.filter((i) => !i.job_id).length;

  return (
    <section ref={ref} aria-labelledby="desk-attention-title" className={`${CARD} scroll-mt-4`}>
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--card-border)]">
        <h2 id="desk-attention-title" className="text-sm font-bold text-text">
          Needs attention
        </h2>
        {/* Same figure as the KPI: distinct jobs + schedule gaps (a job can sit in several groups). */}
        <span className="text-xs text-muted">
          <strong className="text-text font-mono tabular-nums">{orderCount}</strong> {orderCount === 1 ? "order" : "orders"}
        </span>
      </div>

      {groups.length === 0 ? (
        <div className="px-4 py-8 flex items-start gap-3">
          <CircleCheck size={20} className="text-[var(--success-ink)] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-text">Nothing needs attention</p>
            <p className="mt-1 text-xs text-muted">
              Every open order has a ship date, cutting lines, dimensions and a checked address, everything on the
              schedule sheet has been entered, and no ship date or time change is waiting to be seen.
            </p>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-[var(--card-border)]">
          {groups.map(({ rule, rows }) => (
            <Group
              key={rule}
              rule={rule}
              rows={rows}
              onOpenJob={onOpenJob}
              onNewOrder={onNewOrder}
              canAck={canAck}
              ack={ack}
              onSeen={markSeen}
            />
          ))}
        </div>
      )}
    </section>
  );
});

const OPEN_BTN =
  "min-h-[44px] flex items-center gap-2 px-4 py-2 text-left cursor-pointer hover:bg-[var(--ghost-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]";
const SIDE_BTN =
  "shrink-0 min-h-[44px] px-3 inline-flex items-center gap-1 rounded-md border border-[var(--input-border)] text-xs font-semibold text-text cursor-pointer hover:bg-[var(--ghost-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

function Group({
  rule,
  rows,
  onOpenJob,
  onNewOrder,
  canAck,
  ack,
  onSeen,
}: {
  rule: AttentionRule;
  rows: AttentionItem[];
  onOpenJob: (jobId: string) => void;
  onNewOrder: (invoice: string) => void;
  canAck: boolean;
  ack: AckState;
  onSeen: (jobId: string) => void;
}) {
  const headingId = `desk-attn-${rule}`;
  return (
    <div role="group" aria-labelledby={headingId} className="py-2">
      <div className="flex items-center justify-between gap-2 px-4 py-1.5">
        <h3 id={headingId} className="text-xs font-semibold uppercase tracking-wider text-muted">
          {RULE_LABELS[rule].label}
        </h3>
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold font-mono tabular-nums bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]">
          {rows.length}
        </span>
      </div>
      <ul>
        {rows.map((item, i) => (
          <li key={`${item.job_id ?? item.invoice_number ?? "gap"}-${i}`}>
            {item.job_id && rule === "schedule_changed" && canAck ? (
              <>
                <div className="flex items-stretch">
                  <button type="button" onClick={() => onOpenJob(item.job_id!)} className={`flex-1 min-w-0 ${OPEN_BTN}`}>
                    <ItemText item={item} />
                  </button>
                  <div className="flex items-center pr-4 pl-1">
                    <button
                      type="button"
                      onClick={() => onSeen(item.job_id!)}
                      disabled={ack.pending.has(item.job_id)}
                      aria-label={`Mark the ship date/time change seen for ${item.invoice_number ? `invoice ${item.invoice_number}` : "this order"}`}
                      className={`${SIDE_BTN} disabled:opacity-60 disabled:cursor-wait`}
                    >
                      <Check size={14} aria-hidden="true" />
                      {ack.pending.has(item.job_id) ? "Saving…" : "Seen"}
                    </button>
                  </div>
                </div>
                {ack.errors[item.job_id] && (
                  <p role="alert" className="px-4 pb-2 text-xs font-semibold text-[var(--danger-ink)]">
                    {ack.errors[item.job_id]}
                  </p>
                )}
              </>
            ) : item.job_id ? (
              <button type="button" onClick={() => onOpenJob(item.job_id!)} className={`w-full ${OPEN_BTN}`}>
                <ItemText item={item} />
                <ChevronRight size={16} className="text-muted shrink-0" aria-hidden="true" />
              </button>
            ) : (
              <div className="min-h-[44px] flex items-center gap-2 px-4 py-2">
                <ItemText item={item} />
                <button
                  type="button"
                  onClick={() => onNewOrder(item.invoice_number ?? "")}
                  aria-label={`New order for invoice ${item.invoice_number ?? ""}`}
                  className={SIDE_BTN}
                >
                  <Plus size={14} aria-hidden="true" />
                  New order
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default AttentionPanel;
