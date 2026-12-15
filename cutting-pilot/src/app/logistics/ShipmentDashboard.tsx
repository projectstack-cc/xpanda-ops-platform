"use client";
// src/app/logistics/ShipmentDashboard.tsx
// Outbound shipment logistics dashboard.
// Features:
// - Operational KPI stats widgets at the top (This Week, Pending, In Transit, Delivered 30d)
// - View switcher: Daily Breakdown List vs Interactive Month Calendar
// - Week selector: This Week (default) ↔ Next Week toggle, with week arrows and Show All
// - Instant client-side search across customer, invoice, trailer, carrier, BOL
// - Daily grouping of shipments with day headers, piece/bdft sums, and status badges
// - Alternating Generate BOL ↔ View BOL actions with live refresh on generation
// lgx-c-02: a row click opens ShipmentPanel (the Job Board's side-panel shell, lgx-c-01) -- docked
// beside the list on lg+ (app shell: useShellTop, list + panel scroll on their own), full screen below.
// It replaced the row drop-down; Edit shipment (ShipmentEditModal) is its footer.
// lgx-c-03: each day's table became a list (LinkedListGroups) whose rows pick a layout from the
// measured width of the list column's content box (useElementWidth): wide >= 1000px one-line grid,
// compact 640-999px two-line rows, card < 640px phone cards. A docked panel narrows the column, so it
// drives the layout without the window changing. No horizontal scroll at any width.
import { useCallback, useEffect, useState, useMemo, useRef, type KeyboardEvent } from "react";
import {
  Truck,
  CheckCircle2,
  Clock,
  Navigation,
  RefreshCw,
  Mail,
  Receipt,
} from "lucide-react";
import PlatformHeader from "@/components/PlatformHeader";
import ShipmentRow, { ROW_GRID, ROW_HEADERS, entryLiveLoads, type ShipmentRowLayout } from "@/components/logistics/ShipmentRow";
import ShipmentPanel from "@/components/logistics/ShipmentPanel";
import { useShellTop } from "@/components/panel/useShellTop";
import LinkedListGroups from "@/components/linked/LinkedListGroups";
import { useElementWidth } from "@/lib/useElementWidth";
import ShipmentCalendar from "./ShipmentCalendar";
import BolViewerModal from "@/components/logistics/BolViewerModal";
import BolGenerateModal from "@/components/logistics/BolGenerateModal";
import BolEditorModal, { type EditorTarget } from "@/components/logistics/BolEditorModal";
import ShipmentEditModal from "@/components/logistics/ShipmentEditModal";
import LoadingSheetButton from "@/components/logistics/LoadingSheetButton";
import ToLoadSheetButton from "@/components/logistics/ToLoadSheetButton";
import FuelSurchargeControl from "@/components/logistics/FuelSurchargeControl";
import StatTile from "@/components/dashboard/StatTile";
import DashboardToolbar from "@/components/dashboard/DashboardToolbar";
import ViewModeToggle from "@/components/dashboard/ViewModeToggle";
import WeekSelector from "@/components/dashboard/WeekSelector";
import SearchInput from "@/components/dashboard/SearchInput";
import FilterSelect from "@/components/dashboard/FilterSelect";
import DayGroupHeader from "@/components/dashboard/DayGroupHeader";
import { getMondayForOffset } from "@/lib/week";
import StatBreakdownModal from "@/components/logistics/StatBreakdownModal";
import ChangeBanner from "@/components/changeAlerts/ChangeBanner";
import { useChangeAlerts } from "@/lib/changeAlerts/useChangeAlerts";
import { changeMarkOf } from "@/lib/changeAlerts/types";
import { boardPermissions } from "@/lib/board/permissions";
import type { ShipmentDetail, ShipmentListItem, LogisticsStats } from "@/components/logistics/types";
import type { BolRecord } from "@/lib/bolShared";
import { SkelDayHeader, SkelRegion, SkelTable } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";

interface ShipmentDashboardProps {
  userName: string;
  isAdmin: boolean;
  permissions: Record<string, { view?: boolean; edit?: boolean }>;
}

// Matches shipments/route.ts's STAT_PREDICATES keys exactly -- the KPI tile drilldown
// (StatBreakdownModal) fetches GET /v2/api/shipments?stat=<key> with these.
const STAT_LABELS: Record<string, string> = {
  outbound_this_week: "Outbound This Week",
  pending_outbound: "Pending Outbound",
  in_transit: "In Transit",
  delivered_30d: "Delivered (30d)",
};

// Status filter options (same 8, same order as before board-ui-01's toolbar extraction).
const SHIPMENT_STATUS_OPTIONS = [
  { value: "not_started", label: "Not Started" },
  { value: "in_production", label: "In Production" },
  { value: "ready_to_ship", label: "Ready to Ship" },
  { value: "loading", label: "Loading" },
  { value: "loaded", label: "Loaded" },
  { value: "in_transit", label: "In Transit" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
];

export default function ShipmentDashboard({
  userName,
  isAdmin,
  permissions,
}: ShipmentDashboardProps) {
  const [rows, setRows] = useState<ShipmentListItem[] | null>(null);
  const [calendarRows, setCalendarRows] = useState<ShipmentListItem[] | null>(null);
  const [stats, setStats] = useState<LogisticsStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // View mode: 'list' or 'calendar'
  const [viewMode, setViewMode] = useState<"list" | "calendar">("list");

  // Week offset: 0 = This Week, 1 = Next Week, null = Show All
  const [weekOffset, setWeekOffset] = useState<number | null>(0);

  // Search and status filter
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  // skel-01: skeleton on the first load only; an error always wins. A week / filter / view change
  // keeps the rows on screen, dimmed, until the new ones land (a plain refresh doesn't dim).
  const firstLoad = loading && !rows && !error;
  const showSkel = useShowSkeleton(firstLoad);
  const queryKey = `${viewMode}|${weekOffset}|${statusFilter}`;
  const [rowsKey, setRowsKey] = useState<string | null>(null);
  const stale = loading && !!rows && rowsKey !== queryKey;

  // Modals
  const [viewerJobId, setViewerJobId] = useState<string | null>(null);
  const [generateJobId, setGenerateJobId] = useState<string | null>(null);
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);
  // lgx-review-01: true while the viewer is showing the post-generate review step. Survives the
  // viewer -> editor -> viewer round-trip (handleEditFromViewer/handleEditorCancel/Saved only touch
  // viewerJobId), and is reset whenever the viewer closes, so View BOL always opens in normal mode.
  const [viewerReview, setViewerReview] = useState(false);
  const [editingShipment, setEditingShipment] = useState<ShipmentListItem | null>(null);
  const [statModalKey, setStatModalKey] = useState<string | null>(null);

  // lgx-c-02: the shipment side panel, keyed on entry_key ?? id (a split order has one entry per day).
  // detailCacheRef is a plain Map (not state) -- mirrors ShippingInfoModal.tsx's jobCache -- so
  // reopening an already-fetched shipment is instant and doesn't re-render every row. panelRefresh
  // is bumped every time the cache is cleared (save, Generate, Acknowledge, BOL delete) so the open
  // panel re-reads.
  const rootRef = useShellTop();
  const [panelKey, setPanelKey] = useState<string | null>(null);
  const [panelRefresh, setPanelRefresh] = useState(0);
  const detailCacheRef = useRef<Map<string, ShipmentDetail>>(new Map());
  const lastPanelShipmentRef = useRef<ShipmentListItem | null>(null);
  // lgx-c-03: bumped when a row's "Time changed" pill opens the panel (it scrolls to Shipping).
  const [panelScrollNonce, setPanelScrollNonce] = useState(0);
  // trk-03: bumped when a row's "Delivery problem" chip opens the panel (it scrolls to Delivery).
  const [deliveryScrollNonce, setDeliveryScrollNonce] = useState(0);
  const openPanel = useCallback((s: ShipmentListItem, opts?: { shipping?: boolean; delivery?: boolean }) => {
    setPanelKey(s.entry_key ?? s.id);
    if (opts?.shipping) setPanelScrollNonce((n) => n + 1);
    if (opts?.delivery) setDeliveryScrollNonce((n) => n + 1);
  }, []);
  // chg-03: open logistics change warnings (polled 60 s) → sticky banner, row chips, the panel's Changes.
  // A banner click opens the order's first shipment row (this week's list, else the calendar's, else a
  // ?job_id= lookup for other weeks) and bumps changesScroll (monotonic) so the panel scrolls to Changes.
  const changeAlerts = useChangeAlerts("logistics");
  const [changesScroll, setChangesScroll] = useState(0);
  const changesSeq = useRef(0);
  const [bannerRow, setBannerRow] = useState<ShipmentListItem | null>(null);
  const bannerOpenSeq = useRef(0);
  const refreshAlerts = changeAlerts.refresh;

  // lgx-c-03: row layout from the list column's content width (0 = not measured yet -> CSS fallback).
  const [listRef, listWidth] = useElementWidth<HTMLDivElement>();
  const rowLayout: ShipmentRowLayout =
    listWidth === 0 ? "auto" : listWidth >= 1000 ? "wide" : listWidth >= 640 ? "compact" : "card";
  const clearDetailCache = useCallback(() => {
    detailCacheRef.current.clear();
    setPanelRefresh((n) => n + 1);
  }, []);

  // Mirrors DockBoard.tsx's existing client-side pattern for this exact permission key -- the
  // Shipment Edit Modal gates Trailer # editability on it, matching the server's
  // X-User-Can-Manage-Loading check in shipments/[id]/route.ts.
  const canManageLoading = isAdmin || permissions?.["logistics.loading.manage"]?.edit === true;
  const canEditDashboard = isAdmin || permissions?.["logistics.dashboard"]?.edit === true;
  // Invoice Analytics link mirrors middleware (lgx-roll-01): page + /v2/api/logistics are logistics.dashboard.
  const canSeeInvoiceAnalytics = isAdmin || permissions?.["logistics.dashboard"]?.view === true;
  // lbr-11: Load Builder is v2-only — same audience as middleware's logistics.load-builder gate.
  const canUseLoadBuilder = isAdmin || permissions?.["logistics.load-builder"]?.view === true;
  const canEditBol = isAdmin || permissions?.["logistics.bol"]?.edit === true;
  // lgx-link-02: trailer group / stops / zones in the shipment panel, the Job Board's rule (jobs.archive edit).
  const canEditJob = boardPermissions(isAdmin, permissions).canEditJob;

  const activeWeekInfo = useMemo(() => {
    if (weekOffset === null) return null;
    return getMondayForOffset(weekOffset);
  }, [weekOffset]);

  // Primary loader
  const load = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();

      if (viewMode === "list" && weekOffset !== null) {
        const { mondayStr } = getMondayForOffset(weekOffset);
        params.set("week", mondayStr);
      } else {
        // Calendar view or Show All: load wider window
        params.set("days", "90");
      }

      if (statusFilter) {
        params.set("status", statusFilter);
      }

      const res = await fetch(`/v2/api/shipments?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || "Couldn't load the shipment list.");
        return;
      }
      setError(null);
      setRows(json.data ?? []);
      setRowsKey(`${viewMode}|${weekOffset}|${statusFilter}`);
      if (json.stats) {
        setStats(json.stats);
      }
    } catch {
      setError("Network error — couldn't reach the server.");
    } finally {
      setLoading(false);
    }
  }, [weekOffset, viewMode, statusFilter]);

  // Load calendar-specific broader dataset if switching to calendar
  useEffect(() => {
    if (viewMode === "calendar") {
      (async () => {
        try {
          const res = await fetch("/v2/api/shipments?days=365");
          const json = await res.json();
          if (res.ok && json.ok) {
            setCalendarRows(json.data ?? []);
          }
        } catch {
          // fallback to standard rows
        }
      })();
    }
  }, [viewMode]);

  useEffect(() => {
    load();
  }, [load]);

  // lgx-deep-01: /v2/logistics?job=<id>[&entry=<entry_key>][&changes=1] opens that shipment's panel once, after the
  // first list load (falls back to ?job_id= for other weeks). Params are stripped so refresh/back don't reopen.
  const deepLinkDone = useRef(false);
  useEffect(() => {
    if (deepLinkDone.current || rows === null) return;
    deepLinkDone.current = true;
    const url = new URL(window.location.href);
    const jobParam = url.searchParams.get("job");
    if (!jobParam) return;
    const entryParam = url.searchParams.get("entry");
    const scrollChanges = url.searchParams.get("changes") === "1";
    for (const k of ["job", "entry", "changes"]) url.searchParams.delete(k);
    window.history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash);
    void openJob(jobParam, { entryKey: entryParam, scrollChanges });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot on first list load
  }, [rows]);

  // Bounded distance/ETA cache warm-up -- list view ONLY, never Calendar (whose 365-day fetch
  // can hold hundreds of rows -- warming that inline would risk an ORS quota burn that degrades
  // Invoice Analytics' own mileage stats). Caps at 2 sequential batches of 8 ids per mount/load
  // and never re-attempts an id already tried this session (warmAttemptedRef), so re-renders
  // triggered by this effect's own setRows merge don't loop.
  const warmAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (viewMode !== "list" || !rows || !rows.length) return;

    // split-days-02: a split order appears once per day -- dedupe its id.
    const pendingIds = Array.from(new Set(rows
      .filter((r) => r.distance_status === "pending" && !warmAttemptedRef.current.has(r.id))
      .map((r) => r.id)));
    if (!pendingIds.length) return;

    const idsToWarm = pendingIds.slice(0, 16); // 2 server batches of MAX_IDS_PER_CALL (8)
    idsToWarm.forEach((id) => warmAttemptedRef.current.add(id));

    let cancelled = false;
    (async () => {
      for (let i = 0; i < idsToWarm.length; i += 8) {
        if (cancelled) return;
        const batch = idsToWarm.slice(i, i + 8);
        try {
          const res = await fetch(`/v2/api/shipments/distances?ids=${batch.join(",")}`);
          const json = await res.json();
          if (cancelled || !res.ok || !json.ok) continue;
          setRows((prev) =>
            prev
              ? prev.map((r) => {
                  const d = json.results?.[r.id];
                  return d
                    ? { ...r, miles_from_origin: d.miles, duration_sec: d.durationSec, distance_status: d.status }
                    : r;
                })
              : prev
          );
        } catch {
          // best-effort warm -- id stays marked attempted for this session, ok to leave "pending"
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [viewMode, rows]);

  function handleEditFromViewer(bols: BolRecord[], jobId: string, index: number) {
    setViewerJobId(null);
    setEditorTarget({ jobId, bols, index });
  }

  function handleEditorCancel() {
    if (editorTarget) setViewerJobId(editorTarget.jobId);
    setEditorTarget(null);
  }

  function handleEditorSaved() {
    if (editorTarget) setViewerJobId(editorTarget.jobId);
    setEditorTarget(null);
    load();
  }

  function handleGenerateDone(generated: boolean) {
    const jobId = generateJobId;
    setGenerateJobId(null);
    if (generated) {
      // lgx-minimap-01: edits can change address/carrier/loads — drop cached details so they refetch.
      clearDetailCache();
      load(); // Refreshes bol_count so the row (and the panel) flip to "View BOL"
      // lgx-review-01: legacy parity — after Generate, show the packet for review/edits instead of
      // just closing. Also fires on a partial save (savedAny) so the operator sees what did save.
      if (jobId) {
        setViewerReview(true);
        setViewerJobId(jobId);
      }
    }
  }

  function handleViewerClose() {
    setViewerJobId(null);
    setViewerReview(false);
  }

  function handleReviewApprove() {
    handleViewerClose();
    load();
  }

  // Panel "detail changed" (acknowledge, BOL delete) -- drop cached details and refetch so rows and the
  // open panel update. (Was split-days-02's ship-days save; Assign Ship Days was removed in ship-days-01.)
  function handleShipDaysSaved() {
    clearDetailCache();
    load();
    void refreshAlerts();
  }

  // lgx-deep-01: shared by the chg-03 banner and the ?job= deep link. Finds the order's row (this week's list, else
  // the calendar's, else a ?job_id= lookup for other weeks), preferring `entryKey` for a split-day order, and
  // opens its panel. `scrollChanges` bumps changesScroll so the panel scrolls to Changes.
  async function openJob(jobId: string, opts?: { entryKey?: string | null; scrollChanges?: boolean }) {
    const seq = ++bannerOpenSeq.current;
    const pick = (list: ShipmentListItem[] | null) => {
      const mine = list?.filter((r) => r.job_id === jobId) ?? [];
      return (opts?.entryKey ? mine.find((r) => (r.entry_key ?? r.id) === opts.entryKey) : null) ?? mine[0] ?? null;
    };
    let row = pick(filteredRows) ?? pick(rows) ?? pick(calendarRows);
    if (!row) {
      try {
        const res = await fetch(`/v2/api/shipments?job_id=${encodeURIComponent(jobId)}`);
        const json = await res.json();
        if (res.ok && json.ok) row = pick(json.data ?? []);
      } catch {
        // stays closed; the caller can retry
      }
      if (seq !== bannerOpenSeq.current) return; // a later open won
      if (!row) return;
      setBannerRow(row);
    }
    setPanelKey(row.entry_key ?? row.id);
    if (opts?.scrollChanges) setChangesScroll(++changesSeq.current);
  }

  // chg-03: banner row → the order's shipment panel, scrolled to Changes.
  function openFromBanner(jobId: string) {
    return openJob(jobId, { scrollChanges: true });
  }

  function handleShipmentEditClose(saved: boolean) {
    setEditingShipment(null);
    if (saved) {
      // lgx-minimap-01: edits can change address/carrier/loads — drop cached details so they refetch.
      clearDetailCache();
      load();
      void refreshAlerts(); // chg-03: an edit can record a new warning
    }
  }

  // Shared click + keyboard-activation props for the 4 clickable KPI tiles (Task 5) -- opens
  // StatBreakdownModal with the matching key from shipments/route.ts's STAT_PREDICATES map.
  function statTileProps(key: string) {
    return {
      role: "button" as const,
      tabIndex: 0,
      onClick: () => setStatModalKey(key),
      onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setStatModalKey(key);
        }
      },
    };
  }

  // Filtered rows for list view
  const filteredRows = useMemo(() => {
    if (!rows) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;

    return rows.filter((s) => {
      const cust = (s.customer || "").toLowerCase();
      const inv = (s.invoice_number || "").toLowerCase();
      const trailer = (s.trailer_numbers || s.trailer_number || "").toLowerCase();
      const bol = (s.bol_number || "").toLowerCase();
      const carrier = (s.carrier || "").toLowerCase();
      return (
        cust.includes(q) ||
        inv.includes(q) ||
        trailer.includes(q) ||
        bol.includes(q) ||
        carrier.includes(q)
      );
    });
  }, [rows, searchQuery]);

  // Grouped by ship_date for daily breakdown
  const dayGroups = useMemo(() => {
    const map = new Map<string, ShipmentListItem[]>();

    for (const s of filteredRows) {
      const key = (s.day_date ?? s.ship_date) || "No Date";
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }

    const sortedKeys = Array.from(map.keys()).sort((a, b) => {
      if (a === "No Date") return 1;
      if (b === "No Date") return -1;
      return a.localeCompare(b);
    });

    return sortedKeys.map((dateKey) => ({
      dateKey,
      shipments: map.get(dateKey) ?? [],
    }));
  }, [filteredRows]);

  // The open panel's row; kept as the last seen object if a reload drops it, so the panel doesn't vanish mid-read.
  // lgx-c-04: calendar pills open the panel too; they come from calendarRows (the month), not rows (the week).
  const matchesPanel = (s: ShipmentListItem) => (s.entry_key ?? s.id) === panelKey;
  // chg-03: …and the banner's ?job_id= lookup for an order outside both.
  const foundPanelShipment = panelKey
    ? rows?.find(matchesPanel) ?? calendarRows?.find(matchesPanel) ?? (bannerRow && matchesPanel(bannerRow) ? bannerRow : null)
    : null;
  if (foundPanelShipment) lastPanelShipmentRef.current = foundPanelShipment;
  const panelShipment = panelKey
    ? foundPanelShipment ??
      (lastPanelShipmentRef.current && (lastPanelShipmentRef.current.entry_key ?? lastPanelShipmentRef.current.id) === panelKey
        ? lastPanelShipmentRef.current
        : null)
    : null;

  return (
    <div
      ref={rootRef}
      className="min-h-screen lg:min-h-0 lg:h-[calc(100dvh-var(--shell-top,0px))] flex flex-col bg-bg text-text"
    >
      <PlatformHeader
        userName={userName}
        isAdmin={isAdmin}
        permissions={permissions}
        title="Logistics · v2"
        currentPath="/v2/logistics"
      />

      {/* lgx-c-02: on lg+ the list and the docked shipment panel scroll independently under the header. */}
      <div className="flex-1 lg:flex lg:min-h-0">
      <div className="min-w-0 lg:flex-1 lg:overflow-y-auto">
      <div ref={listRef} className="w-full max-w-screen-2xl mx-auto px-4 py-6 space-y-5">
        {/* chg-03: sticky change-warning banner (nothing without open logistics warnings), as on the Job
            Board; the bg-bg band keeps rows from showing through the dark theme's translucent --warn-bg. */}
        <ChangeBanner
          team="logistics"
          jobs={changeAlerts.jobs}
          title={(n) =>
            `${n} ${n === 1 ? "order" : "orders"} changed: ${
              changeAlerts.jobs.some((j) => j.bol.length > 0) ? "check shipping and reprint BOLs" : "check before loading"
            }`
          }
          onOpen={(jobId) => void openFromBanner(jobId)}
          className="sticky top-0 z-20 -my-2 py-2 bg-bg"
        />
        {/* Title & Quick Links */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-text">Shipment Dashboard</h1>
            <p className="text-xs text-muted">Manage outbound shipping schedules, trailer loads, and BOL records</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canUseLoadBuilder && (
              <a
                href="/v2/logistics/load-builder"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-surface text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] no-underline transition-colors"
              >
                <Truck size={14} className="text-muted" />
                Load Builder
              </a>
            )}
            <a
              href="/v2/logistics/loading"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-surface text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] no-underline transition-colors"
            >
              Dock Loading
            </a>
            {/* bem-02: v2 BOL Email Queue; edit-only since bem-01, so hidden without logistics.bol edit. */}
            {canEditBol && (
              <a
                href="/v2/logistics/bol-email"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-surface text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] no-underline transition-colors"
              >
                <Mail size={14} className="text-muted" />
                BOL Email Queue
              </a>
            )}
            {canSeeInvoiceAnalytics && (
              <a
                href="/v2/logistics/invoice-analytics"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-surface text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] no-underline transition-colors"
              >
                <Receipt size={14} className="text-muted" />
                Invoice Analytics
              </a>
            )}
            <LoadingSheetButton mode="day" onPrinted={load} />
            <ToLoadSheetButton />
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-surface text-muted hover:text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer"
              title="Refresh"
              aria-label="Refresh dashboard"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        <FuelSurchargeControl canEdit={canEditDashboard} />

        {/* Top KPI Stats Widgets */}
        <div className={`grid grid-cols-2 md:grid-cols-4 gap-3.5${firstLoad && !showSkel ? " skel-wait" : ""}`}>
          <StatTile
            tileProps={statTileProps("outbound_this_week")}
            label="Outbound This Week"
            orders={stats?.outboundThisWeek}
            loads={stats?.outboundThisWeekLoads}
            caption="scheduled Mon–Sun"
            iconWrapClassName="w-10 h-10 rounded-lg bg-[var(--info-bg)]/20 border border-[var(--info-border)] flex items-center justify-center text-[var(--brand)]"
            icon={<Truck size={20} />}
            loading={firstLoad}
          />
          <StatTile
            tileProps={statTileProps("pending_outbound")}
            label="Pending Outbound"
            orders={stats?.pendingOutbound}
            loads={stats?.pendingOutboundLoads}
            caption="production / ready to ship"
            iconWrapClassName="w-10 h-10 rounded-lg bg-[var(--warn-bg)]/30 border border-[var(--warn-border)] flex items-center justify-center text-[var(--warn-text)]"
            icon={<Clock size={20} />}
            loading={firstLoad}
          />
          <StatTile
            tileProps={statTileProps("in_transit")}
            label="In Transit"
            orders={stats?.inTransit}
            loads={stats?.inTransitLoads}
            caption="en route to customer"
            iconWrapClassName="w-10 h-10 rounded-lg bg-[var(--success-bg)]/20 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400"
            icon={<Navigation size={20} />}
            loading={firstLoad}
          />
          <StatTile
            tileProps={statTileProps("delivered_30d")}
            label="Delivered (30d)"
            orders={stats?.delivered30d}
            loads={stats?.delivered30dLoads}
            caption="completed past 30 days"
            iconWrapClassName="w-10 h-10 rounded-lg bg-[var(--ghost-bg)] border border-[var(--border)] flex items-center justify-center text-muted"
            icon={<CheckCircle2 size={20} />}
            loading={firstLoad}
          />
        </div>

        {/* Toolbar: View Switcher, Week Controls, Search & Filter */}
        <DashboardToolbar
          left={
            <>
              <ViewModeToggle value={viewMode} onChange={setViewMode} />
              {/* Week Toggles (Visible in List View) */}
              {viewMode === "list" && (
                <WeekSelector weekOffset={weekOffset} onChange={setWeekOffset} label={activeWeekInfo?.label} />
              )}
            </>
          }
          right={
            <>
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search customer, invoice, trailer, BOL…"
              />
              <FilterSelect
                value={statusFilter}
                onChange={setStatusFilter}
                allLabel="All Statuses"
                options={SHIPMENT_STATUS_OPTIONS}
              />
            </>
          }
        />

        {/* Error Alert */}
        {error && (
          <div className="rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-sm px-4 py-3 flex items-center justify-between">
            <span>{error}</span>
            <button
              type="button"
              onClick={load}
              className="underline cursor-pointer font-semibold text-xs ml-3"
            >
              Retry
            </button>
          </div>
        )}

        {/* Main Content Area */}
        {firstLoad ? (
          showSkel ? (
            <SkelRegion label="Loading shipments…" className="space-y-6">
              {[6, 4].map((n, g) => (
                <div key={g} className="space-y-2">
                  <SkelDayHeader />
                  <SkelTable
                    rows={n}
                    cols={ROW_HEADERS.length}
                    colWidths={["minmax(0,2fr)", "minmax(0,1.1fr)", "minmax(0,1.2fr)", "minmax(0,0.9fr)", "minmax(0,0.8fr)", "minmax(0,0.6fr)", "minmax(0,0.8fr)", "minmax(100px,1fr)", "176px"]}
                    headers={ROW_HEADERS}
                    rowH={60}
                    mobileRowH={96}
                  />
                </div>
              ))}
            </SkelRegion>
          ) : null
        ) : viewMode === "calendar" ? (
          /* Calendar View */
          <ShipmentCalendar
            shipments={calendarRows || rows || []}
            onOpen={openPanel}
            onFilterDate={(dateStr) => {
              setSearchQuery(dateStr);
              setViewMode("list");
            }}
          />
        ) : (
          /* Daily Breakdown List View */
          <div className={`space-y-6 transition-opacity${stale ? " opacity-60" : ""}`} aria-busy={stale || undefined}>
            {dayGroups.length === 0 ? (
              <div className="rounded-xl border border-[var(--card-border)] bg-surface p-12 text-center">
                <p className="text-sm font-medium text-text">No outbound shipments found.</p>
                <p className="text-xs text-muted mt-1">
                  {searchQuery
                    ? "Try adjusting your search keywords or clearing filters."
                    : weekOffset === 0
                    ? "No shipments are scheduled for this week. Switch to Next Week or Show All."
                    : "No shipments scheduled for this period."}
                </p>
                {(searchQuery || statusFilter || weekOffset !== 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setStatusFilter("");
                      setWeekOffset(0);
                    }}
                    className="mt-4 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--border)] text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] cursor-pointer"
                  >
                    Reset to This Week
                  </button>
                )}
              </div>
            ) : (
              dayGroups.map(({ dateKey, shipments }) => {
                // split-days-02: a split entry contributes its share of the order total (prorated evenly by
                // load -- no per-load BDFT exists yet), so a split order isn't counted in full on every day.
                const hasSplit = shipments.some((s) => s.day_loads);
                const totalBdft = shipments.reduce((sum, s) => {
                  const val = typeof s.total_bdft === "string" ? parseFloat(s.total_bdft) : s.total_bdft;
                  const share = s.day_loads ? s.day_loads.length / Math.max(s.load_count ?? 1, 1) : 1;
                  return sum + (val || 0) * share;
                }, 0);
                const liveCount = shipments.filter((s) => entryLiveLoads(s) !== null).length;

                return (
                  <div key={dateKey} className="space-y-2">
                    {/* Day Section Header */}
                    <DayGroupHeader
                      dateKey={dateKey}
                      count={shipments.length}
                      noun={["shipment", "shipments"]}
                      extra={
                        <>
                          {totalBdft > 0 && (
                            <span title={hasSplit ? "Split orders prorated evenly by load" : undefined}>
                              <strong className="text-text tabular-nums font-mono">
                                {hasSplit ? "≈" : ""}
                                {totalBdft.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                              </strong>{" "}
                              BDFT
                            </span>
                          )}
                          {/* live-02: shipments on this day with a live load. */}
                          {liveCount > 0 && (
                            <span title="Live load — driver waits at the dock">
                              · <strong className="text-text tabular-nums">{liveCount}</strong> live
                            </span>
                          )}
                        </>
                      }
                    />

                    {/* Day list (lgx-c-03: was a fixed-min-width table in a sideways-scrolling box) */}
                    <div
                      data-layout={rowLayout}
                      className="overflow-hidden rounded-xl border border-[var(--card-border)] bg-surface shadow-xs"
                    >
                      {(rowLayout === "wide" || rowLayout === "auto") && (
                        <div
                          aria-hidden="true"
                          className={`${rowLayout === "auto" ? "hidden md:grid" : "grid"} ${ROW_GRID} px-3 py-2.5 border-x-2 border-x-transparent border-b border-[var(--line)] bg-[var(--ghost-bg)] text-xs font-semibold text-muted`}
                        >
                          {ROW_HEADERS.map((h, i) => (
                            <div key={h} className={i === ROW_HEADERS.length - 1 ? "text-right" : undefined}>
                              {h}
                            </div>
                          ))}
                        </div>
                      )}
                      <LinkedListGroups
                        rows={shipments}
                        keyOf={(s) => s.entry_key ?? String(s.id)}
                        renderRow={(s) => (
                          <ShipmentRow
                            shipment={s}
                            onViewBol={setViewerJobId}
                            onGenerateBol={setGenerateJobId}
                            onOpen={openPanel}
                            selected={panelKey === (s.entry_key ?? s.id)}
                            layout={rowLayout}
                            changeMark={s.job_id ? changeMarkOf(changeAlerts.byJobId.get(s.job_id)) : null}
                          />
                        )}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
      </div>

      <ShipmentPanel
        shipment={panelShipment}
        onClose={() => setPanelKey(null)}
        cache={detailCacheRef.current}
        refreshKey={panelRefresh}
        canManageLoading={canManageLoading}
        canUseLoadBuilder={canUseLoadBuilder}
        canEditBol={canEditBol}
        canEditJob={canEditJob}
        canSeeRates={canSeeInvoiceAnalytics}
        onEdit={setEditingShipment}
        onViewBol={setViewerJobId}
        onGenerateBol={setGenerateJobId}
        onChanged={handleShipDaysSaved}
        scrollNonce={panelScrollNonce}
        deliveryScrollNonce={deliveryScrollNonce}
        changeAlerts={panelShipment?.job_id ? changeAlerts.byJobId.get(panelShipment.job_id) : undefined}
        canAckLines={canEditDashboard}
        changesScroll={changesScroll}
        onChangesScrolled={() => setChangesScroll(0)}
        onChangeAlertsChanged={() => void refreshAlerts()}
      />
      </div>

      {/* Modals (z-50, above the panel's phone overlay z-[45]) */}
      <BolViewerModal
        jobId={viewerJobId}
        onClose={handleViewerClose}
        reviewMode={viewerReview}
        onApprove={handleReviewApprove}
        onEdit={handleEditFromViewer}
        canManageLoading={canManageLoading}
        onDeleted={load}
      />

      <BolGenerateModal
        jobId={generateJobId}
        onClose={handleGenerateDone}
      />

      <BolEditorModal
        target={editorTarget}
        onCancel={handleEditorCancel}
        onSaved={handleEditorSaved}
      />

      <ShipmentEditModal
        shipment={editingShipment}
        canManageLoading={canManageLoading}
        onClose={handleShipmentEditClose}
      />

      <StatBreakdownModal
        statKey={statModalKey}
        label={statModalKey ? STAT_LABELS[statModalKey] ?? "" : ""}
        onClose={() => setStatModalKey(null)}
      />
    </div>
  );
}

