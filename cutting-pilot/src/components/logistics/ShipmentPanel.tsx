"use client";
// src/components/logistics/ShipmentPanel.tsx
// lgx-c-02 — the /v2/logistics shipment side panel. A row click opens it (it replaces the row
// drop-down, whose logic moved here). Built from components/panel/ (lgx-c-01) so
// it matches the Job Board's OrderPanel: docked 440px beside the list on lg+, full screen below.
// Read-only: the full edit stays ShipmentEditModal ("Edit shipment" in the footer), opened by the
// dashboard above the panel. Every BOL action, the loading sheet, the signed BOL, Build Load,
// Acknowledge and Delete all BOLs are reachable here, so Kevin never leaves the board.
// Reads GET /v2/api/shipments/:id, which stays under the logistics.dashboard permission the dashboard
// itself already requires -- see that route's header comment for why it doesn't delegate to
// /v2/api/jobs/:id or /v2/api/board/:id (both gated on the separate "jobs" key). The dashboard's
// detailCacheRef map caches it, so reopening an already-fetched shipment is instant.
// Shipments with no order (!job_id): destination, shipping and loads show; parts, load-times,
// Acknowledge and the order-based BOL actions hide.
// lgx-boldel-01 -- manager-only "Delete all BOLs" (legacy `deleteAllBolsForJob` parity) via
// `DELETE /v2/api/bols?job_id=`; refused with an inline message if any load has shipped.
// dlv-04 -- the Shipping time lists per-load delivery times (GET /v2/api/orders/:id/load-times);
// loads the schedule sheet changed show `was <old>` in warn tokens, with an Acknowledge button
// (POST …/load-times/ack) for the users the dashboard's other loading edits are for (canManageLoading).
// ship-days-01 -- Assign Ship Days removed: the schedule (job_load_times, mirrored onto
// loading_assignments.ship_date by D1 triggers) sets each load's day. The "Ships <day>" label stays.
// chg-03 -- a "Changes" section first (above Destination) through chg-02's ChangesSection with
// team=logistics: "BOL changes" → Reprinted & verified (logistics.bol edit, kind bol) and "Line
// changes" → Acknowledge line changes (logistics.dashboard edit, kind lines); each clears only its kind.
// Order-linked shipments only. The dashboard's banner click scrolls to it (changesScroll).
// lgx-link-02 -- a "Trailer group & zones" section between Parts and BOL & documents, reusing the Job
// Board's OrderLinksSection (picker fed by GET /v2/api/board/link-candidates) and OffloadZonesSection.
// Editable with jobs.archive edit (canEditJob) on an active order only, the OrderPanel rule; writes go
// through the existing legacy PUT /api/jobs + PUT /api/jobs/:id/zones and PUT /v2/api/board/trailer-stops.
// When the order already has a BOL or saved load plan, a non-blocking notice says to rebuild + reprint.
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Eye, FilePlus, FileText, Truck } from "lucide-react";
import SidePanel from "@/components/panel/SidePanel";
import { BodySkeleton, Field, HeadingSkeleton, Section, focusRing, footerBtn } from "@/components/panel/parts";
import PhotoGalleryModal from "@/components/loading/PhotoGalleryModal";
import DocumentViewerModal from "@/components/DocumentViewerModal";
import { LiveLoadChip, LiveLoadPill, liveTimeLabel } from "@/components/LiveLoadMarker";
import type { LoadTimeRow } from "@/components/orders/LoadTimesEditor";
import { formatEtDateTime } from "@/lib/etDateTime";
import { formatUsdCents } from "@/lib/money";
import type { JobRates, LoadRate } from "@/lib/logistics/rateEstimate";
import ChangesSection from "@/components/changeAlerts/ChangesSection";
import OrderLinksSection from "@/components/board/OrderLinksSection";
import OffloadZonesSection from "@/components/board/OffloadZonesSection";
import { BOARD_ACTIVE_STATUSES } from "@/lib/board/statusOptions";
import type { JobAlerts } from "@/lib/changeAlerts/types";
import IconAction from "./IconAction";
import LoadingSheetButton from "./LoadingSheetButton";
import SignedBolButton from "./SignedBolButton";
import DeliveryReportsSection from "./DeliveryReportsSection";
import { CustomerPickupBadge, DistanceEta, StatusBadge, entryLiveLoads, fmtDate } from "./ShipmentRow";
import type { ShipmentDetail, ShipmentListItem, ShipmentLoad } from "./types";

// lgx-minimap-01: shared with the Carrier View. Leaflet touches `window` at import -> client-only.
// lgx-c-03: the placeholder reserves the map's own 120px box, so nothing below it moves when the map
// chunk arrives (the "Time changed" scroll to Shipping would otherwise land short).
const DestinationMiniMap = dynamic(() => import("@/components/DestinationMiniMap"), {
  ssr: false,
  loading: () => (
    <div aria-hidden="true" className="mt-3 h-[120px] rounded-md border border-[var(--border)] bg-[var(--ghost-bg)]" />
  ),
});

const PARTS_PREVIEW = 6;

// "Thu 11/5" for a load's ship day (YYYY-MM-DD, local calendar date); "—" when blank/invalid.
function fmtDay(dateStr: string | null | undefined): string {
  const s = String(dateStr ?? "").slice(0, 10);
  const [y, m, d] = s.split("-").map(Number);
  if (!y || !m || !d) return "—";
  const dt = new Date(y, m - 1, d);
  return `${dt.toLocaleDateString("en-US", { weekday: "short" })} ${m}/${d}`;
}

function addressLines(d: ShipmentDetail): string[] {
  const lines: string[] = [];
  if (d.ship_to_company) lines.push(d.ship_to_company);
  if (d.ship_to_attention) lines.push(d.ship_to_attention);
  if (d.ship_to_street) lines.push(d.ship_to_street);
  if (d.ship_to_street2) lines.push(d.ship_to_street2);
  const cityLine = [d.ship_to_city, d.ship_to_state].filter(Boolean).join(", ") + (d.ship_to_zip ? ` ${d.ship_to_zip}` : "");
  if (cityLine.trim()) lines.push(cityLine.trim());
  return lines;
}

const loadsLabel = (s: ShipmentListItem) =>
  s.day_loads ? `Loads ${s.day_loads.map((n) => String(n).padStart(2, "0")).join(", ")} of ${s.load_count}` : null;

export interface ShipmentPanelProps {
  /** The clicked row: id, entry_key, job_id, day_loads, bol_count, live and status come from it. */
  shipment: ShipmentListItem | null;
  onClose: () => void;
  /** The dashboard's detailCacheRef.current. */
  cache: Map<string, ShipmentDetail>;
  /** Bumped by the dashboard whenever it clears the cache (save, Generate, Acknowledge, delete). */
  refreshKey: number;
  canManageLoading: boolean;
  canUseLoadBuilder: boolean;
  canEditBol: boolean;
  /** lgx-link-02: jobs.archive edit (trailer group, stops, zones) -- boardPermissions(...).canEditJob. */
  canEditJob?: boolean;
  /** rate-01: logistics.dashboard view (Invoice Analytics audience) -- shows estimated Seal freight per load. */
  canSeeRates?: boolean;
  onEdit: (shipment: ShipmentListItem) => void;
  onViewBol: (jobId: string) => void;
  onGenerateBol: (jobId: string) => void;
  /** Generic "detail changed" refresh (acknowledge, BOL delete): the dashboard clears the cache and reloads. */
  onChanged: () => void;
  /** lgx-c-03: bumped when the row's "Time changed" pill opened the panel -- scroll to Shipping once loaded. */
  scrollNonce?: number;
  /** trk-03: bumped when the row's "Delivery problem" chip opened the panel -- scroll to Delivery once loaded. */
  deliveryScrollNonce?: number;
  /** chg-03: this order's open logistics change warnings (the dashboard's polled list). */
  changeAlerts?: JobAlerts;
  /** chg-03: logistics.dashboard edit -- "Acknowledge line changes". */
  canAckLines?: boolean;
  /** chg-03: non-zero after a banner click -- scroll Changes into view, then onChangesScrolled. */
  changesScroll?: number;
  onChangesScrolled?: () => void;
  /** chg-03: after an ack -- refresh the dashboard's warnings (banner + row chips). */
  onChangeAlertsChanged?: () => void;
}

export default function ShipmentPanel(props: ShipmentPanelProps) {
  const s = props.shipment;
  // The "Acknowledged" line outlives the body's remount (the dashboard's refresh re-keys it).
  const [ackFlash, setAckFlash] = useState<string | null>(null);
  // lgx-c-03: the last scrollNonce acted on, so a refresh remount doesn't scroll again.
  const [scrolledNonce, setScrolledNonce] = useState(0);
  const [deliveryScrolled, setDeliveryScrolled] = useState(0);
  if (!s) return null;
  const nonce = props.scrollNonce ?? 0;
  const deliveryNonce = props.deliveryScrollNonce ?? 0;
  const entryKey = s.entry_key ?? s.id;
  return (
    <ShipmentPanelBody
      key={`${entryKey}:${props.refreshKey}`}
      {...props}
      shipment={s}
      acknowledged={ackFlash === entryKey}
      onAcknowledged={() => setAckFlash(entryKey)}
      scrollToShipping={nonce > scrolledNonce}
      onScrolled={() => setScrolledNonce(nonce)}
      scrollToDelivery={deliveryNonce > deliveryScrolled}
      onDeliveryScrolled={() => setDeliveryScrolled(deliveryNonce)}
    />
  );
}

function ShipmentPanelBody({
  shipment: s,
  onClose,
  cache,
  canManageLoading,
  canUseLoadBuilder,
  canEditBol,
  canEditJob = false,
  canSeeRates = false,
  onEdit,
  onViewBol,
  onGenerateBol,
  onChanged,
  acknowledged,
  onAcknowledged,
  scrollToShipping,
  onScrolled,
  scrollToDelivery,
  onDeliveryScrolled,
  changeAlerts,
  canAckLines = false,
  changesScroll = 0,
  onChangesScrolled,
  onChangeAlertsChanged,
}: ShipmentPanelProps & {
  shipment: ShipmentListItem;
  acknowledged: boolean;
  onAcknowledged: () => void;
  scrollToShipping: boolean;
  onScrolled: () => void;
  scrollToDelivery: boolean;
  onDeliveryScrolled: () => void;
}) {
  const shipmentId = s.id;
  const jobId = s.job_id;
  const [detail, setDetail] = useState<ShipmentDetail | null>(cache.get(shipmentId) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // lgx-photos-01: index into allPhotos of the open gallery photo (null = closed).
  const [gallery, setGallery] = useState<number | null>(null);
  // lgx-boldel-01: two-step arm/confirm (house pattern -- PartsLibraryPanel/BolViewerModal), no window.confirm().
  const [delArmed, setDelArmed] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  // dlv-04: per-load delivery times + acknowledge.
  const [loadTimes, setLoadTimes] = useState<LoadTimeRow[] | null>(null);
  const [ackBusy, setAckBusy] = useState(false);
  const [ackError, setAckError] = useState<string | null>(null);
  const [showAllParts, setShowAllParts] = useState(false);
  // rate-01: estimated Seal freight per load. Best-effort: any failure just shows nothing.
  const [rates, setRates] = useState<JobRates | null>(null);
  useEffect(() => {
    if (!canSeeRates || !jobId) return;
    let cancelled = false;
    fetch(`/v2/api/logistics/rate-estimate?jobId=${encodeURIComponent(jobId)}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (!cancelled && b?.ok) setRates(b as JobRates);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canSeeRates, jobId]);
  const rateFor = (n: number): LoadRate | undefined => rates?.loads.find((l) => l.load_number === n && l.estimate);
  const dollars = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`;
  // lgx-c-04: the packing slip opens in DocumentViewerModal (the Job Board panel's viewer).
  const [slipOpen, setSlipOpen] = useState(false);
  const shippingRef = useRef<HTMLDivElement>(null);
  // trk-03: the Delivery section (driver delivery reports); the row's "Delivery problem" chip scrolls here.
  const deliveryRef = useRef<HTMLDivElement>(null);

  // lgx-c-03: opened from the row's "Time changed" pill -- same scroll as the heading chip, once the
  // Shipping section exists.
  // lgx-c-04: when the detail comes from the cache the scroll runs before the sections below Shipping
  // (load times, parts) arrive, so the body is still too short to bring Shipping to the top. For up to
  // 2s it re-aligns whenever the body grows, and stops as soon as the user scrolls themselves.
  const hasDetail = detail !== null;
  const hasReports = (detail?.delivery_reports?.length ?? 0) > 0;
  useEffect(() => {
    if (!scrollToDelivery || !hasDetail) return;
    onDeliveryScrolled();
    deliveryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToDelivery, hasDetail, hasReports]);
  const followStopRef = useRef<() => void>(() => {});
  useEffect(() => () => followStopRef.current(), []);
  useEffect(() => {
    if (!scrollToShipping || !hasDetail) return;
    const el = shippingRef.current;
    onScrolled();
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    const scroller = el.closest(".overflow-y-auto");
    if (!scroller) return;
    let lastHeight = scroller.scrollHeight;
    let frame = 0;
    const until = performance.now() + 2000;
    const stop = () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("wheel", stop);
      scroller.removeEventListener("touchstart", stop);
      scroller.removeEventListener("keydown", stop);
    };
    const tick = () => {
      if (performance.now() > until) return stop();
      if (scroller.scrollHeight !== lastHeight) {
        lastHeight = scroller.scrollHeight;
        el.scrollIntoView({ block: "start" });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    scroller.addEventListener("wheel", stop, { passive: true });
    scroller.addEventListener("touchstart", stop, { passive: true });
    scroller.addEventListener("keydown", stop);
    followStopRef.current = stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToShipping, hasDetail]);

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    fetch(`/v2/api/orders/${encodeURIComponent(jobId)}/load-times`)
      .then((r) => r.json().then((json) => ({ ok: r.ok, json })))
      .then(({ ok, json }) => {
        if (!cancelled && ok && json.ok && Array.isArray(json.times)) setLoadTimes(json.times);
      })
      .catch(() => {
        // Best-effort: Shipping time falls back to the shipment's delivery_time.
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  useEffect(() => {
    const cached = cache.get(shipmentId);
    if (cached) {
      setDetail(cached);
      setError(null);
      return;
    }
    let cancelled = false;
    setError(null);
    fetch(`/v2/api/shipments/${encodeURIComponent(shipmentId)}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (!json.ok || !json.data) {
          setError(json.error || "Couldn't load shipment details.");
          return;
        }
        cache.set(shipmentId, json.data);
        setDetail(json.data);
      })
      .catch(() => {
        if (!cancelled) setError("Network error — couldn't reach the server.");
      });
    return () => {
      cancelled = true;
    };
  }, [shipmentId, cache, attempt]);

  async function handleAck(id: string) {
    setAckBusy(true);
    setAckError(null);
    try {
      const res = await fetch(`/v2/api/orders/${encodeURIComponent(id)}/load-times/ack`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setAckError(data.error || `HTTP ${res.status}`);
        return;
      }
      onAcknowledged();
      // Generic "detail changed" refresh: the dashboard clears the cache, reloads the list (the row's
      // "Time changed" pill clears) and re-keys this panel, which re-reads the load times.
      onChanged();
    } catch {
      setAckError("Network error — could not acknowledge.");
    } finally {
      setAckBusy(false);
    }
  }

  async function handleDeleteAllBols(id: string) {
    setDelError(null);
    setDelBusy(true);
    try {
      const res = await fetch(`/v2/api/bols?job_id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setDelError(data.detail || data.error || `HTTP ${res.status}`);
        setDelArmed(false);
        return;
      }
      setDelArmed(false);
      // Generic "detail changed" refresh: the dashboard clears the cache and reloads the list, so the
      // row's bol_count drops to 0 and both the row and this panel flip back to Generate BOL.
      onChanged();
    } catch {
      setDelError("Network error — could not delete.");
    } finally {
      setDelBusy(false);
    }
  }

  // lgx-photos-01: every load's photos flattened in display order, so the gallery cycles through the
  // whole order; flatIndex lets each thumbnail open the gallery at itself. Memoized so the gallery's
  // reset-on-photos-change effect doesn't fire on unrelated re-renders.
  const { allPhotos, flatIndex } = useMemo(() => {
    const all: NonNullable<ShipmentLoad["photos"]> = [];
    const idx = new Map<string, number>();
    for (const ld of detail?.loads ?? []) {
      for (const p of ld.photos ?? []) {
        idx.set(p.id, all.length);
        all.push(p);
      }
    }
    return { allPhotos: all, flatIndex: idx };
  }, [detail]);
  const photoSrc = (pid: string) =>
    `/v2/api/shipments/${encodeURIComponent(shipmentId)}/loading-photo/${encodeURIComponent(pid)}`;

  const rowLive = entryLiveLoads(s);
  // live-02: the order's live load numbers (live-01); each matching load row gets the live pill.
  const liveLoads = s.live_load ? s.live_loads ?? [] : [];
  // live-03: Live Load arrival display per live load.
  const liveTimes = s.live_times ?? {};
  const bolCount = Number(s.bol_count || 0);
  const hasBol = bolCount > 0 || Boolean(s.bol_number);
  const isCancelled = s.status === "cancelled";
  const isDelivered = s.status === "delivered";
  const timeChanged = Boolean(s.delivery_time_changed);

  const meta = [s.invoice_number && `INV ${s.invoice_number}`, fmtDate(s.day_date ?? s.ship_date), loadsLabel(s)].filter(Boolean);
  const heading = (
    <>
      <p className="text-xs font-mono tabular-nums text-muted break-words">{meta.join(" · ")}</p>
      <h2 className="text-lg font-bold leading-snug break-words">{s.customer || "Unknown"}</h2>
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <StatusBadge status={s.status} />
        {rowLive && (
          <LiveLoadChip
            loads={rowLive.length ? rowLive : undefined}
            time={liveTimeLabel(s.live_times, rowLive.length ? rowLive : s.day_loads ?? s.live_loads)}
          />
        )}
        {Boolean(s.is_customer_pickup) && <CustomerPickupBadge />}
        {timeChanged && (
          <button
            type="button"
            onClick={() => shippingRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            aria-label="Delivery time changed — show shipping times"
            className={`inline-flex items-center min-h-[44px] cursor-pointer rounded-full ${focusRing}`}
          >
            <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]">
              Time changed
            </span>
          </button>
        )}
      </div>
    </>
  );

  // split-days-02: a split day row shows only that day's loads; the per-load "Ships" line shows when a
  // load's own day differs from the order date, or the order's loads land on more than one distinct day.
  const orderDay = String(s.ship_date ?? "").slice(0, 10);
  const allLoads = detail?.loads ?? [];
  const loads = s.day_loads ? allLoads.filter((ld) => s.day_loads!.includes(Number(ld.load_number) || 0)) : allLoads;
  const effDays = new Set(allLoads.map((ld) => String(ld.load_ship_date ?? "").trim().slice(0, 10) || orderDay));
  const multiDay = effDays.size > 1;
  const parts = detail?.line_items ?? [];
  // lgx-link-02: shipped / archived orders are read-only, as in OrderPanel.
  const jobActive = BOARD_ACTIVE_STATUSES.has(detail?.job_status ?? "");
  const editJob = canEditJob && jobActive;
  const zonesOn = Boolean(Number(detail?.offload_zones_enabled ?? 0)); // SQLite 0/1, or a boolean
  const hasPlan = bolCount > 0 || Boolean(Number(detail?.has_saved_load ?? 0));
  const lines = detail ? addressLines(detail) : [];
  const changedTimes = (loadTimes ?? []).some((t) => t.changed_at && !t.change_acked_at);

  const footer = (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={() => onEdit(s)}
        className={`${footerBtn} bg-[var(--primary-bg)] text-[var(--primary-text)] hover:opacity-90`}
      >
        Edit shipment
      </button>
      {canUseLoadBuilder && jobId && (
        <a
          href={`/v2/logistics/load-builder?job_id=${jobId}`}
          className={`${footerBtn} border border-[var(--input-border)] text-text no-underline hover:bg-[var(--ghost-bg)]`}
        >
          <Truck size={16} aria-hidden="true" />
          Build Load
        </a>
      )}
    </div>
  );

  return (
    <>
      <SidePanel
        ariaLabel="Shipment details"
        backLabel="Logistics"
        closeLabel="Close shipment panel"
        onClose={onClose}
        heading={detail || error ? heading : <HeadingSkeleton />}
        footer={footer}
      >
        {!detail && !error && <BodySkeleton loadingLabel="Loading shipment…" />}

        {!detail && error && (
          <div role="alert" className="mx-5 flex items-center justify-between gap-3 text-sm text-[var(--warn-text)]">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className={`min-h-[44px] px-2 font-semibold underline cursor-pointer ${focusRing}`}
            >
              Retry
            </button>
          </div>
        )}

        {detail && (
          <>
            {jobId && (
              <ChangesSection
                jobId={jobId}
                team="logistics"
                ackKind="bol"
                hasOpen={!!changeAlerts && changeAlerts.lines.length + changeAlerts.bol.length > 0}
                openKey={changeAlerts ? [...changeAlerts.bol, ...changeAlerts.lines].map((a) => a.id).join(",") : ""}
                canAck={canEditBol}
                groups={[
                  {
                    kind: "bol",
                    heading: "BOL changes",
                    label: "Reprinted & verified",
                    canAck: canEditBol,
                    noPermissionNote: "Ask someone with BOL edit rights to reprint and verify.",
                  },
                  {
                    kind: "lines",
                    heading: "Line changes",
                    label: "Acknowledge line changes",
                    canAck: canAckLines,
                    noPermissionNote: "Ask a logistics dashboard editor to acknowledge.",
                  },
                ]}
                onAcked={() => onChangeAlertsChanged?.()}
                scrollRequest={changesScroll}
                onScrolled={onChangesScrolled}
              />
            )}
            {jobId && detail.delivery_reports && detail.delivery_reports.length > 0 && (
              <DeliveryReportsSection
                reports={detail.delivery_reports}
                jobId={jobId}
                hasSignedBol={Boolean(s.has_signed_bol)}
                canAck={canAckLines}
                onAcked={onChanged}
                sectionRef={deliveryRef}
              />
            )}
            <Section title="Destination">
              {detail.dest ? (
                <div className="-mt-3">
                  <DestinationMiniMap lat={detail.dest.lat} lng={detail.dest.lng} address={detail.dest.address} />
                </div>
              ) : (
                <p className="text-xs text-muted">No map: this address couldn&apos;t be located.</p>
              )}
              {lines.length ? (
                <div className="text-sm leading-snug break-words">
                  {lines.map((line, i) => (
                    <div key={i} className={i === 0 ? "font-medium" : undefined}>
                      {line}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">No address on file.</p>
              )}
              <DistanceEta shipment={s} />
            </Section>

            <div ref={shippingRef} className="scroll-mt-2">
              <Section title="Shipping">
                <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                  <Field label="Carrier">{detail.carrier || "—"}</Field>
                  <Field label="Time">
                    {jobId && loadTimes && loadTimes.some((t) => t.display) ? (
                      <span className="block space-y-0.5">
                        {loadTimes
                          .filter((t) => t.display)
                          .map((t) => {
                            const changed = !!t.changed_at && !t.change_acked_at;
                            return (
                              <span key={t.load_number} className="block">
                                <span className="tabular-nums">Load {t.load_number} · {t.display}</span>
                                {changed && t.prev_display && (
                                  <span className="ml-1.5 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]">
                                    was {t.prev_display}
                                  </span>
                                )}
                              </span>
                            );
                          })}
                      </span>
                    ) : (
                      detail.delivery_time || "—"
                    )}
                  </Field>
                  <Field label="Loads">{detail.load_count ?? 1}</Field>
                  {/* Per-load BOL numbers aren't in the detail route (no API change in lgx-c-02): the row's BOL #. */}
                  <Field label="BOL #">
                    <span className="font-mono tabular-nums">{s.bol_number || "—"}</span>
                  </Field>
                </dl>
                {canManageLoading && jobId && changedTimes && (
                  <button
                    type="button"
                    onClick={() => handleAck(jobId)}
                    disabled={ackBusy}
                    className="min-h-[44px] px-3 rounded-md border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {ackBusy ? "Acknowledging…" : "Acknowledge"}
                  </button>
                )}
                {(ackError || acknowledged) && (
                  <p role="status" className={`text-xs font-semibold ${ackError ? "text-[var(--danger-ink)]" : "text-[var(--success-ink)]"}`}>
                    {ackError || "Acknowledged"}
                  </p>
                )}
              </Section>
            </div>

            {loads.length > 0 && (
              <Section title={`Loads · ${loads.length}`}>
                <ul className="divide-y divide-[var(--line)] text-sm">
                  {loads.map((ld, i) => {
                    const n = Number(ld.load_number) || 0;
                    // Suffix from the integer load_number (never the bol_number string), multi-load only.
                    const suffix = (detail.load_count ?? 1) > 1 && n > 0 ? `-${String(n).padStart(2, "0")}` : "";
                    const deliveredAt = formatEtDateTime(ld.delivered_at);
                    return (
                      <li key={`${ld.load_number ?? "x"}-${i}`} className="py-2 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {liveLoads.includes(n) ? (
                            <>
                              <LiveLoadPill className="text-sm tabular-nums">{suffix || "Load"}</LiveLoadPill>
                              {liveTimes[n] && <span className="text-xs font-semibold tabular-nums">Arrives {liveTimes[n]}</span>}
                            </>
                          ) : (
                            <span className="font-mono tabular-nums font-semibold">{suffix || "Load"}</span>
                          )}
                          <StatusBadge status={ld.loading_status} />
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted tabular-nums">
                          {ld.trailer_number && (
                            <span>
                              Trailer <span className="font-mono text-text">{ld.trailer_number}</span>
                            </span>
                          )}
                          {ld.load_ship_date && (multiDay || String(ld.load_ship_date).slice(0, 10) !== orderDay) && (
                            <span>Ships {fmtDay(ld.load_ship_date)}</span>
                          )}
                          {deliveredAt && <span>Delivered {deliveredAt}</span>}
                          {(() => {
                            const r = rateFor(n)?.estimate;
                            if (!r) return null;
                            const tip =
                              r.basis === "zip"
                                ? `Median of the last ${r.samples} Seal charges to this ZIP${r.latest ? ` (latest ${fmtDay(r.latest)})` : ""}. Estimate only — not a quote.`
                                : "No recent Seal charges to this ZIP — ballpark from driving distance. Estimate only — not a quote.";
                            return (
                              <span title={tip}>
                                Est. freight <span className="text-text font-semibold">~{dollars(r.amount)}</span>
                                {r.basis === "distance" && " ballpark"}
                              </span>
                            );
                          })()}
                        </div>
                        {(ld.photos ?? []).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {(ld.photos ?? []).map((p) => {
                              const label = `Loading photo — ${p.uploaded_by || "Unknown"} · ${formatEtDateTime(p.created_at) || "—"}`;
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  aria-label={label}
                                  title={label}
                                  onClick={() => setGallery(flatIndex.get(p.id) ?? 0)}
                                  className={`w-14 h-14 rounded-md border border-[var(--border)] overflow-hidden cursor-pointer ${focusRing}`}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={photoSrc(p.id)} alt={p.filename || "Loading photo"} loading="lazy" className="w-full h-full object-cover" />
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {ld.qr_additional_info && (
                          <p className="text-xs">
                            <span className="font-semibold text-muted">Driver note (QR): </span>
                            {ld.qr_additional_info}
                          </p>
                        )}
                        {(ld.carrier_charges ?? []).length > 0 && (
                          <div className="text-xs">
                            <span className="font-semibold text-muted">Carrier fees: </span>
                            <span className="font-semibold tabular-nums">{formatUsdCents(ld.carrier_charges_total_cents)}</span>
                            <ul className="mt-0.5 space-y-0.5">
                              {ld.carrier_charges.map((c, ci) => (
                                <li key={`${c.created_at}-${ci}`} className="text-muted break-words">
                                  <span className="font-semibold text-text tabular-nums">{formatUsdCents(c.fee_amount_cents)}</span>
                                  {" · "}
                                  <span className="text-text whitespace-pre-wrap">{c.notes}</span>
                                  {" · "}
                                  {c.created_by_name || "Carrier"}
                                  {" · "}
                                  <span className="tabular-nums">{formatEtDateTime(c.created_at)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {(() => {
                  const est = loads.map((ld) => rateFor(Number(ld.load_number) || 0)?.estimate).filter(Boolean) as NonNullable<LoadRate["estimate"]>[];
                  if (est.length < 2) return null;
                  const total = est.reduce((sum, e) => sum + e.amount, 0);
                  const ballpark = est.some((e) => e.basis === "distance");
                  return (
                    <p className="text-xs text-muted pt-1" title="Sum of the per-load Seal estimates above. Estimate only — not a quote.">
                      Est. Seal freight for {est.length} loads{" "}
                      <span className="text-text font-semibold tabular-nums">~{dollars(total)}</span>
                      {ballpark && " ballpark"}
                    </p>
                  );
                })()}
                {s.day_loads && allLoads.length > loads.length && (
                  <p className="text-xs text-muted">The order&apos;s other loads ship on another day; they have their own row.</p>
                )}
              </Section>
            )}

            {jobId && (
              <Section title={`Parts · ${parts.length}`}>
                {parts.length === 0 && <p className="text-sm text-muted">No parts on this order.</p>}
                <ul className="divide-y divide-[var(--line)] text-sm">
                  {(showAllParts ? parts : parts.slice(0, PARTS_PREVIEW)).map((li, i) => (
                    <li key={i} className="flex items-start justify-between gap-4 py-2">
                      <span className="min-w-0 break-words">
                        {[li.dimensions, li.description].filter(Boolean).join(" · ") || "—"}
                        <span className="block text-xs text-muted">Part # {li.part_number || "Foam"}</span>
                      </span>
                      <span className="shrink-0 font-mono font-semibold tabular-nums">{li.quantity ?? 0}</span>
                    </li>
                  ))}
                </ul>
                {!showAllParts && parts.length > PARTS_PREVIEW && (
                  <button
                    type="button"
                    onClick={() => setShowAllParts(true)}
                    className={`min-h-[44px] text-sm font-semibold text-[var(--link)] cursor-pointer ${focusRing}`}
                  >
                    Show all {parts.length}
                  </button>
                )}
              </Section>
            )}

            {jobId && detail && (
              <Section title="Trailer group & zones">
                <OrderLinksSection
                  jobId={jobId}
                  trailerGroupId={detail.job_trailer_group_id ?? null}
                  canEdit={editJob}
                  onChanged={onChanged}
                />
                <OffloadZonesSection
                  jobId={jobId}
                  enabled={zonesOn}
                  lineItems={parts}
                  canEdit={editJob}
                  disabled={false}
                  onChanged={onChanged}
                />
                {editJob && hasPlan && (
                  <p className="text-xs text-[var(--warn-text)]">
                    This order already has a {bolCount > 0 ? "BOL" : "saved load plan"}. After changing zones, rebuild the
                    load in Load Builder and regenerate the BOL. The printed zone columns don&apos;t update on their own.
                  </p>
                )}
              </Section>
            )}

            {jobId && (
              <Section title="BOL & documents">
                {/* Same actions, components and disabled reasons as the row's BolActions. */}
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <span className="flex items-center gap-2 min-w-0">
                    <LoadingSheetButton
                      mode="order"
                      jobId={jobId}
                      disabledReason={isCancelled ? "Cancelled" : null}
                      printedAt={s.loading_sheet_printed_at ?? null}
                      printedBy={s.loading_sheet_printed_by ?? null}
                    />
                    <span aria-hidden="true">Loading sheet</span>
                  </span>
                  <span className="flex items-center gap-2 min-w-0">
                    <SignedBolButton jobId={jobId} available={Boolean(s.has_signed_bol)} />
                    <span aria-hidden="true">Signed BOL</span>
                  </span>
                  <span className="flex items-center gap-2 min-w-0">
                    {hasBol ? (
                      <IconAction icon={Eye} label="View Bill of Lading" onClick={() => onViewBol(jobId)} />
                    ) : (
                      <IconAction
                        icon={FilePlus}
                        label="Generate Bill of Lading"
                        variant="primary"
                        disabledReason={isCancelled ? "Cancelled" : null}
                        onClick={() => onGenerateBol(jobId)}
                      />
                    )}
                    <span aria-hidden="true">{hasBol ? "View BOL" : "Generate BOL"}</span>
                  </span>
                  {canUseLoadBuilder && (
                    <span className="flex items-center gap-2 min-w-0">
                      <IconAction
                        icon={Truck}
                        label="Open Load Builder"
                        href={`/v2/logistics/load-builder?job_id=${jobId}`}
                        disabledReason={isDelivered ? "Already delivered" : isCancelled ? "Cancelled" : null}
                      />
                      <span aria-hidden="true">Build Load</span>
                    </span>
                  )}
                  {Boolean(detail.has_packing_slip) && (
                    <span className="flex items-center gap-2 min-w-0">
                      <IconAction icon={FileText} label="View packing slip" onClick={() => setSlipOpen(true)} />
                      <span aria-hidden="true">Packing slip</span>
                    </span>
                  )}
                </div>

                {canManageLoading && canEditBol && bolCount > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {delError && <p className="basis-full text-xs text-[var(--danger-ink)]">{delError}</p>}
                    {delArmed ? (
                      <>
                        <span className="basis-full text-xs text-muted">
                          Delete all {bolCount} BOL{bolCount === 1 ? "" : "s"} and their signed copies?
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteAllBols(jobId)}
                          disabled={delBusy}
                          className="min-h-[44px] px-3 rounded-md bg-[var(--danger-bg)] text-[var(--danger-text)] text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {delBusy ? "Deleting…" : "Confirm delete"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDelArmed(false)}
                          disabled={delBusy}
                          className="min-h-[44px] px-3 rounded-md border border-[var(--border)] bg-[var(--surface)] text-xs font-semibold text-text cursor-pointer disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDelError(null);
                          setDelArmed(true);
                        }}
                        className="min-h-[44px] px-3 rounded-md border border-[var(--danger-bg)] bg-[var(--surface)] text-xs font-semibold text-[var(--danger-bg)] cursor-pointer hover:bg-[color-mix(in_srgb,var(--danger-bg)_10%,transparent)]"
                      >
                        Delete all BOLs
                      </button>
                    )}
                  </div>
                )}
              </Section>
            )}
          </>
        )}
      </SidePanel>

      {/* Siblings of the panel, not children: inside it they'd be trapped under its z-[45] on phones. */}
      <PhotoGalleryModal
        jobId={gallery !== null ? (jobId ?? "x") : null}
        onClose={() => setGallery(null)}
        photos={allPhotos}
        imageSrc={photoSrc}
        startIndex={gallery ?? 0}
      />
      {jobId && (
        <DocumentViewerModal
          isOpen={slipOpen}
          onClose={() => setSlipOpen(false)}
          title="Packing slip"
          src={`/api/jobs/${jobId}/packing-slip`}
          filename={`packing-slip-${jobId}.pdf`}
        />
      )}
    </>
  );
}
