"use client";
// src/components/orders/desk/OrderDesk.tsx — ord-dash-02
// Orders intake desk (/v2/orders, live since ord-dash-04). KPI row (MetricTile ×5; ord-dash-06 adds "To enter") →
// ord-dash-06 ToEnterQueue (full width: schedule-sheet invoices not on the platform) → Needs attention (≈⅓, sticky
// on lg) beside Recent orders (≈⅔); single column on phones, attention above recent.
// Data: GET /v2/api/orders/desk?from&to (contract src/types/ordersDesk.ts). Refetched after every
// overlay close that may have changed data (entry slide-over close/Done, edit save).
// Overlays: ONE union state → only one modal / slide-over is ever open.
//   detail → OrderDetailModal (read-only: no quickEdit, no onViewBol; its cut-list viewer covers printing)
//   edit   → OrderEditModal (boardJobs omitted — see BACKLOG)
//   entry  → OrderEntryForm embedded in SlideOver size="xl"; its success screen stays in the panel.
//   batch  → ord-dash-03 BatchSlipPanel in SlideOver size="xl". Its state lives in useBatchSlips HERE
//            (SlideOver unmounts children when closed). Fix opens `entry` with the row's File; Done or
//            the form's X returns to `batch`. A Created / Existing-order link opens `detail` with
//            returnTo "batch". Closing the batch with uncreated rows asks in-panel first.
// ord-dash-05: basis (entered | ship) + view (list | calendar, ship only) live here and in the URL
// (?basis=ship&view=calendar, history.replaceState — no localStorage). A basis switch resets the range
// to that basis's default preset. Calendar fetches basis=ship for the controlled month (1st → last
// day: CalendarView leaves out-of-month cells blank, so that is the visible range, ≤ 31 days).
// jbr-05: ?edit=<id> (the Job Board panel's "Full edit in Orders →") opens the edit overlay on mount when
// canEdit (ignored otherwise); ?edit and ?from are stripped in the same URL write as ?basis/?view.
// ?from=board is held in a ref: when that edit closes (✕ or after save) the desk goes back to
// /v2/board?job=<id> (jbr-01 deep link) and clears the ref, so later desk edits close normally.
// Seen on "Ship date/time changed" needs admin or logistics.dashboard edit (the ack route's gate).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FileStack, Plus, RefreshCw } from "lucide-react";
import PlatformHeader from "@/components/PlatformHeader";
import MetricTile from "@/components/dashboard/MetricTile";
import { type RangeValue } from "@/components/dashboard/RangeSelector";
import { type ViewMode } from "@/components/dashboard/ViewModeToggle";
import SlideOver from "@/components/SlideOver";
import OrderEntryForm from "@/components/orders/OrderEntryForm";
import OrderDetailModal from "@/components/board/OrderDetailModal";
import OrderEditModal from "@/components/board/OrderEditModal";
import AttentionPanel from "@/components/orders/desk/AttentionPanel";
import ToEnterQueue from "@/components/orders/desk/ToEnterQueue";
import RecentOrders, { SHIP_PRESETS, SkeletonRows } from "@/components/orders/desk/RecentOrders";
import BatchSlipPanel from "@/components/orders/desk/BatchSlipPanel";
import { useBatchSlips } from "@/components/orders/desk/useBatchSlips";
import { etNowWallClock } from "@/lib/etDateTime";
import { presetRange } from "@/lib/reports/range";
import type { DeskBasis, DeskResponse } from "@/types/ordersDesk";

interface Props {
  userName: string;
  isAdmin: boolean;
  permissions: Record<string, { view?: boolean; edit?: boolean }>;
}

type Overlay =
  | { kind: "none" }
  | { kind: "detail"; id: string; returnTo?: "batch" }
  | { kind: "edit"; id: string }
  | { kind: "entry"; invoice?: string; fixRowId?: string }
  | { kind: "batch" };

const PRIMARY_BTN =
  "min-h-[44px] px-4 inline-flex items-center gap-2 rounded-md bg-[var(--brand)] text-white text-sm font-semibold cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const SECONDARY_BTN =
  "min-h-[44px] px-4 inline-flex items-center gap-2 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

function defaultRange(basis: DeskBasis, today: string): RangeValue {
  const preset = basis === "ship" ? SHIP_PRESETS[0] : "this_week";
  return { preset, ...presetRange(preset as Exclude<RangeValue["preset"], "custom">, today) };
}

const pad2 = (n: number) => String(n).padStart(2, "0");
/** First / last calendar day (YYYY-MM-DD) of the month containing `m` (local parts, never toISOString). */
function monthBounds(m: Date): { from: string; to: string } {
  const y = m.getFullYear();
  const mo = m.getMonth();
  const last = new Date(y, mo + 1, 0).getDate();
  return { from: `${y}-${pad2(mo + 1)}-01`, to: `${y}-${pad2(mo + 1)}-${pad2(last)}` };
}

export default function OrderDesk({ userName, isAdmin, permissions }: Props) {
  const [today] = useState(() => etNowWallClock().date);
  const searchParams = useSearchParams();
  const router = useRouter();
  const [basis, setBasis] = useState<DeskBasis>(() => (searchParams.get("basis") === "ship" ? "ship" : "entered"));
  const [view, setView] = useState<ViewMode>(() =>
    searchParams.get("basis") === "ship" && searchParams.get("view") === "calendar" ? "calendar" : "list"
  );
  const [month, setMonth] = useState<Date>(() => {
    const [y, m] = etNowWallClock().date.split("-").map(Number);
    return new Date(y, m - 1, 1);
  });
  const [range, setRange] = useState<RangeValue>(() => defaultRange(basis, etNowWallClock().date));
  const [data, setData] = useState<DeskResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
  const attentionRef = useRef<HTMLElement>(null);
  const toEnterRef = useRef<HTMLElement>(null);
  const reqId = useRef(0);

  const canEdit = isAdmin || !!permissions.orders?.edit;
  const canAck = isAdmin || !!permissions["logistics.dashboard"]?.edit;

  // jbr-05: ?edit=<id>[&from=board] — read once on mount; the URL write below strips both.
  const fromBoardRef = useRef(false);
  useEffect(() => {
    const id = searchParams.get("edit");
    if (id && canEdit) {
      fromBoardRef.current = searchParams.get("from") === "board";
      setOverlay({ kind: "edit", id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function closeEdit(id: string) {
    if (fromBoardRef.current) {
      fromBoardRef.current = false;
      setOverlay({ kind: "none" });
      router.push(`/board?job=${encodeURIComponent(id)}`);
      return;
    }
    closeOverlay(false);
  }

  // Keep ?basis / ?view in the URL so a reload restores them (other params untouched; jbr-05 also
  // drops the one-shot ?edit / ?from here, so there is a single URL write).
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("edit");
    url.searchParams.delete("from");
    if (basis === "ship") url.searchParams.set("basis", "ship");
    else url.searchParams.delete("basis");
    if (basis === "ship" && view === "calendar") url.searchParams.set("view", "calendar");
    else url.searchParams.delete("view");
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.href);
  }, [basis, view]);

  function changeBasis(next: DeskBasis) {
    setBasis(next);
    setRange(defaultRange(next, today));
  }

  // Entering Calendar always lands on the current month.
  function changeView(next: ViewMode) {
    if (next === "calendar") {
      const [y, m] = today.split("-").map(Number);
      setMonth(new Date(y, m - 1, 1));
    }
    setView(next);
  }

  const calendar = basis === "ship" && view === "calendar";
  const fetchRange = useMemo(
    () => (calendar ? monthBounds(month) : { from: range.from, to: range.to }),
    [calendar, month, range.from, range.to]
  );

  const load = useCallback(async (from: string, to: string, b: DeskBasis) => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const qs = b === "ship" ? `basis=ship&from=${from}&to=${to}` : `from=${from}&to=${to}`;
      const res = await fetch(`/v2/api/orders/desk?${qs}`, { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (id !== reqId.current) return;
      if (!res.ok || !body?.ok) {
        setError(body?.error || `Couldn't load the order desk (HTTP ${res.status}).`);
      } else {
        setData(body as DeskResponse);
      }
    } catch (e: any) {
      if (id !== reqId.current) return;
      setError(`Network error: ${String(e?.message || e)}`);
    }
    if (id === reqId.current) setLoading(false);
  }, []);

  useEffect(() => {
    load(fetchRange.from, fetchRange.to, basis);
  }, [load, fetchRange.from, fetchRange.to, basis]);

  const refetch = useCallback(() => load(fetchRange.from, fetchRange.to, basis), [load, fetchRange.from, fetchRange.to, basis]);

  function closeOverlay(refresh: boolean) {
    setOverlay({ kind: "none" });
    if (refresh) refetch();
  }

  // ord-dash-03: batch packing-slip upload.
  const batch = useBatchSlips(refetch);
  const fixRow = overlay.kind === "entry" && overlay.fixRowId ? batch.rows.find((r) => r.id === overlay.fixRowId) ?? null : null;
  function backToBatch() {
    setOverlay({ kind: "batch" });
    refetch();
  }
  function closeBatch() {
    if (batch.pending > 0) {
      batch.setConfirmingClose(true);
      return;
    }
    batch.clear();
    closeOverlay(true);
  }
  function discardBatch() {
    batch.clear();
    closeOverlay(true);
  }

  const kpis = data?.kpis;
  // ord-dash-06: schedule gaps are the To enter tile / queue now, not part of Needs attention.
  const attentionCount = kpis ? kpis.attention_jobs : undefined;
  const toEnterCount = kpis?.schedule_gaps;

  return (
    <div className="min-h-screen flex flex-col bg-bg text-text">
      <PlatformHeader userName={userName} isAdmin={isAdmin} permissions={permissions} title="Orders · v2" currentPath="/v2/orders" />

      <main className="flex-1 w-full max-w-screen-2xl mx-auto px-4 py-6 space-y-5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-text">Order desk</h1>
            <p className="text-xs text-muted">Orders entered, and what still needs fixing before they reach the floor.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={SECONDARY_BTN} onClick={() => setOverlay({ kind: "batch" })}>
              <FileStack size={16} aria-hidden="true" />
              Upload slips
              {batch.rows.length > 0 && (
                <span className="font-mono tabular-nums text-xs text-muted" aria-label={`${batch.rows.length} in the batch`}>({batch.rows.length})</span>
              )}
            </button>
            <button type="button" className={PRIMARY_BTN} onClick={() => setOverlay({ kind: "entry" })}>
              <Plus size={16} aria-hidden="true" />
              New order
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-sm px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={refetch} className="min-h-[44px] px-3 underline cursor-pointer font-semibold text-xs">
              Retry
            </button>
          </div>
        )}

        {!data && loading ? (
          <DeskSkeleton />
        ) : !data ? null : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <MetricTile label="Entered today" value={kpis!.entered_today} unit={kpis!.entered_today === 1 ? "order" : "orders"} />
              <MetricTile label="Entered this week" value={kpis!.entered_week} unit={kpis!.entered_week === 1 ? "order" : "orders"} />
              <MetricTile label="Board feet this week" value={kpis!.bdft_week.toLocaleString("en-US")} unit="bdft" />
              <MetricTile
                label="Needs attention"
                value={attentionCount}
                caption={attentionCount ? "Show the list" : "All clear"}
                tone={attentionCount ? "warn" : "default"}
                onClick={() => attentionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
              />
              <div className="col-span-2 lg:col-span-1">
                <MetricTile
                  label="To enter"
                  value={toEnterCount}
                  unit={toEnterCount === 1 ? "order" : "orders"}
                  caption={toEnterCount ? "On the schedule, not entered" : "Schedule all entered"}
                  tone={toEnterCount ? "warn" : "default"}
                  onClick={() => toEnterRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
                />
              </div>
            </div>

            <ToEnterQueue
              ref={toEnterRef}
              items={data.to_enter ?? []}
              syncedAt={data.sheet_synced_at ?? null}
              today={today}
              onNewOrder={(invoice) => setOverlay({ kind: "entry", invoice })}
              onUploadSlips={() => setOverlay({ kind: "batch" })}
            />

            {loading && (
              <p className="text-xs text-muted inline-flex items-center gap-1.5" aria-live="polite">
                <RefreshCw size={12} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> Updating…
              </p>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
              <div className="lg:col-span-1 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto min-w-0">
                <AttentionPanel
                  ref={attentionRef}
                  items={data.attention}
                  onOpenJob={(id) => setOverlay({ kind: "detail", id })}
                  canAck={canAck}
                  onChanged={refetch}
                />
              </div>
              <div className={`lg:col-span-2 min-w-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
                <RecentOrders
                  rows={data.recent}
                  range={range}
                  today={today}
                  onRangeChange={setRange}
                  canEdit={canEdit}
                  onOpenJob={(id) => setOverlay({ kind: "detail", id })}
                  onEditJob={(id) => setOverlay({ kind: "edit", id })}
                  basis={basis}
                  onBasisChange={changeBasis}
                  view={view}
                  onViewChange={changeView}
                  month={month}
                  onMonthChange={setMonth}
                />
              </div>
            </div>
          </>
        )}
      </main>

      <OrderDetailModal
        jobId={overlay.kind === "detail" ? overlay.id : null}
        onClose={() => (overlay.kind === "detail" && overlay.returnTo === "batch" ? setOverlay({ kind: "batch" }) : closeOverlay(false))}
      />
      <OrderEditModal
        jobId={overlay.kind === "edit" ? overlay.id : null}
        onClose={() => (overlay.kind === "edit" ? closeEdit(overlay.id) : closeOverlay(false))}
        onSaved={refetch}
        isAdmin={isAdmin}
        permissions={permissions}
      />
      <SlideOver
        isOpen={overlay.kind === "entry"}
        onClose={() => (fixRow ? backToBatch() : closeOverlay(true))}
        title={fixRow ? `Fix slip — ${fixRow.filename}` : "New order"}
        size="xl"
      >
        {overlay.kind === "entry" &&
          (fixRow ? (
            <OrderEntryForm
              key={fixRow.id}
              userName={userName}
              isAdmin={isAdmin}
              permissions={permissions}
              embedded
              initialSlipFile={fixRow.file}
              initialCarrier={fixRow.carrier}
              initialCustomerPickup={fixRow.customerPickup}
              initialProcesses={fixRow.processes}
              onCreated={(job) => batch.markCreated(fixRow.id, job)}
              onDone={backToBatch}
            />
          ) : (
            <OrderEntryForm
              userName={userName}
              isAdmin={isAdmin}
              permissions={permissions}
              embedded
              initialInvoice={overlay.invoice}
              onDone={() => closeOverlay(true)}
            />
          ))}
      </SlideOver>
      <SlideOver isOpen={overlay.kind === "batch"} onClose={closeBatch} title="Batch packing slips" size="xl">
        {overlay.kind === "batch" && (
          <BatchSlipPanel
            batch={batch}
            onFix={(row) => {
              batch.setConfirmingClose(false);
              setOverlay({ kind: "entry", fixRowId: row.id });
            }}
            onOpenJob={(id) => setOverlay({ kind: "detail", id, returnTo: "batch" })}
            onDiscardAndClose={discardBatch}
          />
        )}
      </SlideOver>
    </div>
  );
}

function DeskSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading the order desk">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className={`${i === 4 ? "col-span-2 lg:col-span-1 " : ""}bg-surface border border-[var(--card-border)] rounded p-4 space-y-2 animate-pulse motion-reduce:animate-none`}>
            <div className="h-3 w-2/3 rounded bg-[var(--ghost-bg)]" />
            <div className="h-6 w-1/3 rounded bg-[var(--ghost-bg)]" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <SkeletonRows />
        <div className="lg:col-span-2">
          <SkeletonRows />
        </div>
      </div>
    </div>
  );
}
