// src/components/logistics/ShipmentRow.tsx
// One outbound shipment row for the /v2/logistics dashboard table. Presentational only —
// ShipmentDashboard owns data + refetch, BolActions owns the Build Load / Generate-View BOL
// buttons (kept separate so it can also be reused wherever else BOL actions get surfaced).
// lgx-c-02: a row click opens the shipment side panel (ShipmentPanel) via onOpen -- it was the edit
// modal; Edit shipment now lives in the panel footer. The "View details" toggle and the drill-down
// <tr> are gone (the panel replaced them). The open row gets the Job Board's --info-bg + 3px inset bar.
// lgx-c-03: the <tr> became an <li> for LinkedListGroups, in three width-driven layouts (the dashboard
// measures its list column -- see useElementWidth): `wide` one-line grid rows in the old column order
// (ROW_GRID, header row in the dashboard), `compact` two-line rows, `card` phone cards with a labelled
// action row. Every value the table row showed stays in every layout. Keyboard access: the INV/customer
// text is a real <button> (aria-label "Open shipment …", ring on the <li>). lgx-c-04: its stretched
// ::after overlay is gone (it hid the cells' title tooltips); a click elsewhere on the <li> opens the
// panel instead -- a mouse convenience duplicating the button (lib/rowClick: not on controls, not after
// a drag-selection).
// chg-03: `changeMark` — the order has open logistics change warnings: a "Reprint BOL" (bol alerts) or
// "Changed" (line alerts only) chip beside the customer, plus a 1px --warn-border outline on the <li>
// (outline, so no layout or BOL-column shift).
import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import BolActions from "./BolActions";
import { isOpenButtonClick, isRowOpenClick } from "@/lib/rowClick";
import { formatDuration } from "@/lib/time";
import { formatEtDateTime } from "@/lib/etDateTime";
import { formatUsdCents } from "@/lib/money";
import { capLoadTimesLabel } from "@/lib/loadTimes";
import type { ShipmentListItem } from "./types";
import { LiveLoadChip, liveTimeLabel } from "@/components/LiveLoadMarker";
import StopChip from "@/components/StopChip";
import { entryLiveLoads } from "@/lib/logistics/liveLoad";

const badgeBase = "inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap";

// Tokenized per xpanda-ops-agents.md §9b — status is color + text, never color alone.
export const STATUS_VARIANTS: Record<string, { label: string; cls: string }> = {
  not_started: { label: "Not started", cls: "border border-[var(--border)] text-[var(--text-hint)]" },
  in_production: { label: "In production", cls: "bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)]" },
  ready_to_ship: { label: "Ready to ship", cls: "bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)]" },
  loading: { label: "Loading", cls: "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]" },
  loaded: { label: "Loaded", cls: "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]" },
  in_transit: { label: "In transit", cls: "bg-[var(--success-bg)] text-[var(--success-text)]" },
  delivered: { label: "Delivered", cls: "bg-[var(--ghost-bg)] text-[var(--text-muted)] border border-[var(--border)]" },
  cancelled: { label: "Cancelled", cls: "bg-[var(--danger-bg)] text-[var(--danger-text)]" },
  scheduled: { label: "Scheduled", cls: "border border-[var(--border)] text-[var(--text-hint)]" },
  awaiting: { label: "Awaiting", cls: "border border-[var(--border)] text-[var(--text-hint)]" },
};

// Exported so the Shipment Edit Modal (ShipmentEditModal.tsx) and the KPI drilldown
// (StatBreakdownModal.tsx) can reuse the same status → label/color mapping instead of
// duplicating it — one definition, many call sites, per xpanda-ops-agents.md §9b.
export function StatusBadge({ status }: { status: string }) {
  const v = STATUS_VARIANTS[status] ?? { label: status, cls: "border border-[var(--border)] text-[var(--text-hint)]" };
  return <span className={`${badgeBase} ${v.cls}`}>{v.label}</span>;
}

// live-02: entryLiveLoads moved to lib/logistics/liveLoad.ts in home-02 (shared with the manager home); re-exported.
export { entryLiveLoads };

// lgx-rows-01: jobs.method = 'customer pickup' marker, shown under Carrier (row + calendar detail).

export function CustomerPickupBadge() {
  return (
    <span className={`${badgeBase} bg-[var(--ghost-bg)] text-text border border-[var(--border)]`}>Customer pickup</span>
  );
}

export function fmtDate(dateStr: string | null): string {
  if (!dateStr) return "—";
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function fmtNum(n: number | string | null): string {
  const v = typeof n === "string" ? parseFloat(n) : n;
  if (!v) return "—";
  return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

// driving-car is a free-flow, no-traffic car ETA -- labeled as such via title tooltip so it's
// never mistaken for a truck-accurate delivery estimate.
export function DistanceEta({ shipment: s }: { shipment: ShipmentListItem }) {
  if (s.distance_status === "unavailable") {
    return <span className="text-sm text-muted">—</span>;
  }
  if (s.distance_status === "pending" || s.miles_from_origin == null) {
    return <span className="text-sm text-muted">…</span>;
  }
  return (
    <div title="Est. driving distance/time from the Orlando plant · car profile, no traffic">
      <div className="text-sm font-mono tabular-nums font-semibold text-text">
        {Math.round(s.miles_from_origin).toLocaleString("en-US")} mi
      </div>
      {s.duration_sec != null && (
        <div className="text-xs text-muted">{formatDuration(s.duration_sec)}</div>
      )}
    </div>
  );
}

// lgx-c-03: one-line grid (`wide`), in the old table's column order. Actions is a fixed 176px
// (four 38px icons + three 6px gaps = 170) so the icons line up across rows whatever the status width.
// Status has a 100px floor so the widest status chip ("In production") never spills into the actions.
export const ROW_GRID =
  "grid-cols-[minmax(0,2fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(0,0.6fr)_minmax(0,0.8fr)_minmax(100px,1fr)_176px] items-start gap-3";
export const ROW_HEADERS = ["Customer", "Ship date / time", "Carrier", "Distance / ETA", "Trailer", "BDFT", "BOL #", "Status", "Actions"];

/** `auto` = not measured yet: card below md, wide from md (CSS-driven, so the first render doesn't jump). */
export type ShipmentRowLayout = "wide" | "compact" | "card" | "auto";

const ACTIONS_W = "w-[176px]";
const sep = <span aria-hidden="true"> · </span>;

function loadsChipText(s: ShipmentListItem): string | null {
  if (s.day_loads) return `Loads ${s.day_loads.map((n) => String(n).padStart(2, "0")).join(", ")} of ${s.load_count}`;
  if ((s.load_count ?? 1) > 1) return `${s.load_count} loads`;
  return null;
}

function joinParts(parts: ReactNode[]) {
  const kept = parts.filter((p) => p !== null && p !== false && p !== undefined && p !== "");
  return kept.map((p, i) => (
    <span key={i}>
      {i > 0 && sep}
      {p}
    </span>
  ));
}

interface ShipmentRowProps {
  shipment: ShipmentListItem;
  onViewBol: (jobId: string) => void;
  onGenerateBol: (jobId: string) => void;
  /** opts.shipping: opened from the "Time changed" pill -- the panel scrolls to Shipping. opts.delivery (trk-03):
   * from the "Delivery problem" chip -- the panel scrolls to Delivery. */
  onOpen: (shipment: ShipmentListItem, opts?: { shipping?: boolean; delivery?: boolean }) => void;
  /** lgx-c-02: this row's shipment is open in the side panel. */
  selected?: boolean;
  layout?: ShipmentRowLayout;
  /** chg-03: open logistics change warnings on this row's order ("bol" outranks "lines"). */
  changeMark?: "bol" | "lines" | null;
}

export default function ShipmentRow({
  shipment: s,
  onViewBol,
  onGenerateBol,
  onOpen,
  selected = false,
  layout = "wide",
  changeMark = null,
}: ShipmentRowProps) {
  const carrier = s.carrier || "—";
  const isPickup = Boolean(s.is_customer_pickup);
  const liveLoads = entryLiveLoads(s);
  const loadsText = loadsChipText(s);
  const inv = s.invoice_number ? `INV# ${s.invoice_number}` : "—";
  const trailer = s.trailer_numbers || s.trailer_number || "";
  const bdft = fmtNum(s.total_bdft);
  const dayDate = fmtDate(s.day_date ?? s.ship_date);
  const orderDate = s.day_loads && s.ship_date !== s.day_date ? `Order date ${fmtDate(s.ship_date)}` : null;
  const timeLabel = s.delivery_time ? capLoadTimesLabel(s.delivery_time) : null;
  const hasFees = (s.carrier_charges_count ?? 0) > 0;
  const delivered = s.status === "delivered" && s.delivered_at ? `Delivered ${formatEtDateTime(s.delivered_at)}` : null;
  const openLabel = `Open shipment ${s.invoice_number ? `INV ${s.invoice_number}` : "no INV"}, ${s.customer || "Unknown"}${
    loadsText ? `, ${loadsText}` : ""
  }`;

  const loadsChip = loadsText && (
    // split-days-02: split day-row -- which of the order's loads ship on this day.
    <span className="ml-2 font-sans text-[11px] font-bold text-[var(--brand)]">{loadsText}</span>
  );
  const invLine = (cls: string) => (
    <span className={`${cls} font-mono tabular-nums text-sm font-semibold text-text`}>
      {inv}
      <StopChip stop={s.trailer_stop} className="ml-2 align-middle" />
      {loadsChip}
    </span>
  );
  // The row's real open control (keyboard / assistive tech); the <li> click duplicates it for the mouse.
  const openBtn = (children: ReactNode, cls = "") => (
    <button
      type="button"
      onClick={(e) => {
        if (isOpenButtonClick(e)) onOpen(s);
      }}
      aria-label={openLabel}
      className={`lgx-open block min-w-0 text-left cursor-pointer select-text focus-visible:outline-none ${cls}`}
    >
      {children}
    </button>
  );
  // dlv-04: the schedule sheet changed a load's time — opens the panel scrolled to Shipping.
  const timeChanged = Boolean(s.delivery_time_changed) && s.job_id && (
    <button
      type="button"
      onClick={() => onOpen(s, { shipping: true })}
      className="relative z-10 inline-flex items-center min-h-[44px] cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
      aria-label="Delivery time changed — show details"
    >
      <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]">
        Time changed
      </span>
    </button>
  );
  // trk-03: an open driver delivery issue (refused / partial / damaged, not acknowledged) — red, styled like
  // "Changed"; opens the panel scrolled to Delivery.
  const deliveryChip = Boolean(s.delivery_issue_open) && s.job_id && (
    <button
      type="button"
      onClick={() => onOpen(s, { delivery: true })}
      data-testid="delivery-problem-chip"
      className="relative z-10 inline-flex items-center cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
      aria-label="Delivery problem — show details"
    >
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold whitespace-nowrap bg-[var(--danger-soft-bg)] text-danger-ink border border-[var(--danger-soft-border)]">
        <AlertTriangle size={12} aria-hidden="true" />
        Delivery problem
      </span>
    </button>
  );
  const changedChip = changeMark && (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold whitespace-nowrap bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]">
      <AlertTriangle size={12} aria-hidden="true" />
      {changeMark === "bol" ? "Reprint BOL" : "Changed"}
    </span>
  );
  const live = liveLoads && (
    <LiveLoadChip
      loads={liveLoads.length ? liveLoads : undefined}
      time={liveTimeLabel(s.live_times, liveLoads.length ? liveLoads : s.day_loads ?? s.live_loads)}
    />
  );
  const fees = hasFees && (
    <span
      className={`${badgeBase} bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)] tabular-nums`}
      title="Carrier-entered fees / notes — open the shipment for details"
    >
      Fees {formatUsdCents(s.carrier_charges_total_cents ?? 0)}
    </span>
  );
  const actions = (
    <div className={`${ACTIONS_W} shrink-0 relative z-10 flex justify-end`}>
      <BolActions shipment={s} onViewBol={onViewBol} onGenerateBol={onGenerateBol} />
    </div>
  );
  const distanceText =
    s.distance_status !== "unavailable" && s.distance_status !== "pending" && s.miles_from_origin != null ? (
      <span title="Est. driving distance/time from the Orlando plant · car profile, no traffic" className="tabular-nums">
        {Math.round(s.miles_from_origin).toLocaleString("en-US")} mi
        {s.duration_sec != null && `, ${formatDuration(s.duration_sec)}`}
      </span>
    ) : null;

  // ---- wide: today's <td> contents, one grid cell each ----
  const wide = (cls: string) => (
    <div className={`${cls} ${ROW_GRID} px-3 py-2`}>
      <div className="min-w-0">
        {openBtn(
          <>
            {invLine("block")}
            <span className="block text-xs text-muted whitespace-normal break-words" title={s.customer || ""}>
              {s.customer || "Unknown"}
            </span>
          </>,
          "w-full"
        )}
        {(changedChip || deliveryChip) && <div className="mt-1 flex flex-wrap gap-1">{deliveryChip}{changedChip}</div>}
      </div>
      <div className="min-w-0 text-sm text-text">
        <div>{dayDate}</div>
        {orderDate && <div className="text-xs text-muted">{orderDate}</div>}
        {s.delivery_time && (
          <div className="text-xs text-muted whitespace-nowrap truncate" title={s.delivery_time}>
            {timeLabel}
          </div>
        )}
        {timeChanged}
      </div>
      {/* The pickup / live chips may wrap here: at the narrowest wide width the column is ~95px. */}
      <div className="min-w-0 text-sm text-text [&_span]:max-w-full [&_span]:whitespace-normal">
        {isPickup && !s.carrier ? null : <div>{carrier}</div>}
        {isPickup && (
          <div className={s.carrier ? "mt-1" : undefined}>
            <CustomerPickupBadge />
          </div>
        )}
        {live && <div className="mt-1">{live}</div>}
      </div>
      <div className="min-w-0">
        <DistanceEta shipment={s} />
      </div>
      <div className="min-w-0 truncate text-sm font-mono tabular-nums text-text" title={trailer || undefined}>
        {trailer || "—"}
      </div>
      <div className="min-w-0 text-sm font-mono tabular-nums text-text">{bdft}</div>
      <div className="min-w-0 truncate text-sm font-mono tabular-nums text-text" title={s.bol_number || undefined}>
        {s.bol_number || "—"}
      </div>
      <div className="min-w-0">
        <StatusBadge status={s.status} />
        {delivered && <div className="mt-1 text-xs text-muted tabular-nums">{delivered}</div>}
        {fees && <div className="mt-1">{fees}</div>}
      </div>
      {actions}
    </div>
  );

  // ---- compact: two lines, no "—" fillers ----
  const compact = (
    <div className="flex items-start gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {openBtn(
            <>
              {invLine("inline")}
              <span className="ml-2 text-sm text-text break-words" title={s.customer || ""}>
                {s.customer || "Unknown"}
              </span>
            </>
          )}
          {deliveryChip}
          {changedChip}
          {!(isPickup && !s.carrier) && <span className="text-sm text-text">{carrier}</span>}
          {isPickup && <CustomerPickupBadge />}
          {live}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs text-muted">
          <span>
            {joinParts([
              <span key="d" title={s.delivery_time || undefined}>
                {dayDate}
                {timeLabel && ` ${timeLabel}`}
              </span>,
              orderDate,
              distanceText,
              trailer && <span className="font-mono tabular-nums">Trailer {trailer}</span>,
              bdft !== "—" && <span className="font-mono tabular-nums">{bdft} BDFT</span>,
              s.bol_number && <span className="font-mono tabular-nums">BOL {s.bol_number}</span>,
            ])}
          </span>
          {timeChanged}
        </div>
      </div>
      <div className="shrink-0 flex flex-col items-end gap-1 text-right">
        <StatusBadge status={s.status} />
        {delivered && <div className="text-xs text-muted tabular-nums whitespace-nowrap">{delivered}</div>}
        {fees}
      </div>
      {actions}
    </div>
  );

  // ---- card: phones ----
  const card = (cls: string) => (
    <div className={`${cls} px-3 py-2.5`}>
      <div className="flex items-start gap-2">
        {openBtn(
          <>
            {invLine("block")}
            <span className="mt-0.5 block truncate text-[15px] font-semibold text-text" title={s.customer || ""}>
              {s.customer || "Unknown"}
            </span>
          </>,
          "flex-1"
        )}
        <div className="shrink-0 flex flex-col items-end gap-1 text-right">
          <StatusBadge status={s.status} />
          {delivered && <div className="text-xs text-muted tabular-nums">{delivered}</div>}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
        <span>
          {joinParts([
            <span key="d" title={s.delivery_time || undefined}>
              {dayDate}
              {timeLabel && ` ${timeLabel}`}
            </span>,
            orderDate,
            !(isPickup && !s.carrier) && carrier,
            distanceText,
          ])}
        </span>
        {deliveryChip}
        {changedChip}
        {isPickup && <CustomerPickupBadge />}
        {live}
        {timeChanged}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
        <span>
          {joinParts([
            trailer && <span className="font-mono tabular-nums">Trailer {trailer}</span>,
            s.bol_number && <span className="font-mono tabular-nums">BOL {s.bol_number}</span>,
            bdft !== "—" && <span className="font-mono tabular-nums">{bdft} BDFT</span>,
          ])}
        </span>
        {fees}
      </div>
      {/* The BOL actions stay on phone cards: on logistics they are the main tools. */}
      <div className="relative z-10 mt-2 border-t border-[var(--line)] pt-2">
        <BolActions shipment={s} onViewBol={onViewBol} onGenerateBol={onGenerateBol} labelled />
      </div>
    </div>
  );

  return (
    // Mouse convenience: duplicates the open button (lib/rowClick skips controls and drag-selections).
    <li
      data-entry={s.entry_key ?? s.id}
      onClick={(e) => {
        if (isRowOpenClick(e)) onOpen(s);
      }}
      className={`relative cursor-pointer border-b border-[var(--line)] last:border-0 transition-colors has-[.lgx-open:focus-visible]:ring-2 has-[.lgx-open:focus-visible]:ring-inset has-[.lgx-open:focus-visible]:ring-[var(--brand)] ${
        selected ? "bg-[var(--info-bg)] shadow-[inset_3px_0_0_var(--info-text)]" : "hover:bg-[var(--ghost-bg)]"
      } ${changeMark ? "outline outline-1 -outline-offset-1 outline-[var(--warn-border)]" : ""}`}
    >
      {layout === "wide" && wide("grid")}
      {layout === "compact" && compact}
      {layout === "card" && card("")}
      {layout === "auto" && (
        <>
          {wide("hidden md:grid")}
          {card("md:hidden")}
        </>
      )}
    </li>
  );
}
