"use client";
// src/app/logistics/loading/DockBoard.tsx
// Design read: building this as the interactive dock loading board for loading-team operators
// and managers on a floor tablet, cockpit-dense, bays-as-columns + status queues -- an
// operational port of logistics/loading.html's Overview mode, not a redesign (kanban/master-
// detail would fight the real bay-assignment data model the same way it does in the legacy
// board's own design notes).
//
// Client component: fetches board data (GET /v2/api/loading-bays + /v2/api/loading-assignments)
// and refetches after every mutation (recompute, don't replay -- same rule as unit 2's dashboard
// and the v2 cutting boards).
//
// Parity notes / remaining gap (full detail in CHANGELOG.md; see PXXX-a/-b/-c entries):
//   Team View, search/sort/collapse, the Shipping Info modal, touch drag-and-drop, the
//   "+ Pull Job" flow, and the photo gallery lightbox are all shipped -- ported from
//   logistics/loading.html across PXXX-a/-b/-c.
//   Legacy's `?shipment=` notification deep link IS ported (quickwin-05): resolved via
//   `GET /v2/api/shipments?id=` -> job_id (+ load_number when present) -> loading assignment,
//   same chain as legacy. `?assignment=` deep-linking (scroll + highlight, no modal auto-open --
//   a deliberate deviation from legacy's auto-opened Shipping Info modal) IS ported too.
// The This Week / Show All toggle IS kept (not decorative -- without it Delivered/Awaiting grow
// unbounded at any real data volume). dock-06: it scopes ONLY Awaiting + Delivered; bays, Yard,
// In Transit and Team View always show every load (search still applies).
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import PlatformHeader from "@/components/PlatformHeader";
import DockAssignmentCard, { COMPACT_CARD_H } from "@/components/loading/DockAssignmentCard";
import DockModalHost from "@/components/loading/DockModalHost";
import { useDockActions } from "@/components/loading/useDockActions";
import TeamView from "./TeamView";
import { sortAssignments, type LdSortOrder } from "@/components/loading/sortAssignments";
import { BAY_ACTIVE_STATUSES, inCurrentWeek, type DockAssignment, type DockBay } from "@/components/loading/dockTypes";
import { SkelBar, SkelCards, SkelRegion } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";

// Byte-exact match to logistics/loading.html's LD_COLLAPSE_KEY so an operator's section-collapse
// state survives the legacy->v2 cutover.
const LD_COLLAPSE_KEY = "ld_section_collapsed_v1";

interface DockBoardProps {
  userName: string;
  isAdmin: boolean;
  permissions: Record<string, { view?: boolean; edit?: boolean }>;
}

// One column template for every Overview row so bays and queue tiles share the same columns.
// 6 fluid columns at >=1280px (xl) matches legacy's `.ld-bays-grid { repeat(6, minmax(0,1fr)) }`;
// 3 at md; 1 on mobile.
const TILE_GRID = "grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-2";
// Same 10px left inset for every row as the Awaiting drop zone (p-2 + its 2px drag-ready border),
// so the first column of every row starts at the same x. Headers use the matching 10px.
const ROW_INSET = "p-2 border-2 border-transparent";
const SECTION_H2 = "text-xs font-semibold uppercase tracking-wide text-muted px-2.5";
// Room for two compact cards: 2 x COMPACT_CARD_H + space-y-1.5 (6) + p-2 top+bottom (16) = 318px.
const BAY_BODY_MIN_H = COMPACT_CARD_H * 2 + 6 /* space-y-1.5 */ + 16 /* p-2 top+bottom */;

export default function DockBoard({ userName, isAdmin, permissions }: DockBoardProps) {
  const canManage = isAdmin || permissions?.["logistics.loading.manage"]?.edit === true;
  // dock-05: same gate POST /v2/api/loading-photos enforces server-side.
  const canEditLoading = isAdmin || permissions?.["logistics.loading"]?.edit === true;

  const [bays, setBays] = useState<DockBay[]>([]);
  const [assignments, setAssignments] = useState<DockAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const showSkel = useShowSkeleton(loading && !loadError);
  const [showAll, setShowAll] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortOrder, setSortOrder] = useState<LdSortOrder>("inv_asc");
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<"overview" | "team">("overview");
  const [selectedBayId, setSelectedBayId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const searchParams = useSearchParams();
  // dock-11: the in-board Bay Pair view is retired in favour of /v2/dock. Old
  // `?view=pair&bays=` URLs (kiosk start pages, bookmarks) are sent there with a FULL load --
  // not router.replace -- so layout.tsx's pre-paint light-mode script runs, and replace() keeps
  // the old URL out of history. Nothing renders while it's pending (no board flash).
  const redirectingToDock = searchParams.get("view") === "pair";
  useEffect(() => {
    if (!redirectingToDock) return;
    const bays = (searchParams.get("bays") ?? "").replace(/[^0-9,]/g, "");
    window.location.replace("/v2/dock" + (bays ? "?bays=" + bays : ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The include_archived flag the page mounted with, so the 15s poll keeps a deep-link session's
  // aged-off rows instead of dropping them on the first tick.
  const includeArchivedRef = useRef(false);

  const load = useCallback(async (opts?: { includeArchived?: boolean }) => {
    try {
      const [baysRes, assignRes] = await Promise.all([
        fetch("/v2/api/loading-bays").then((r) => r.json()),
        fetch("/v2/api/loading-assignments" + (opts?.includeArchived ? "?include_archived=1" : "")).then((r) =>
          r.json()
        ),
      ]);
      if (!baysRes.ok || !assignRes.ok) {
        setLoadError(baysRes.error || assignRes.error || "Couldn't load the loading board.");
        return;
      }
      setLoadError(null);
      setBays(baysRes.bays ?? []);
      setAssignments(assignRes.assignments ?? []);
    } catch {
      setLoadError("Network error — couldn't reach the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  // dock-07: mutation handlers + modal state live in the shared hook (also used by Bay Pair).
  const actions = useDockActions({ assignments, load, canManage, canEditLoading });
  const { cardHandlers, actionError } = actions;

  useEffect(() => {
    // A notification deep link needs aged-off (delivered/archived) rows present too, matching
    // legacy's loadDashboard({includeArchived:true}) on the deep-link path.
    const hasDeepLink = !!(searchParams.get("assignment") || searchParams.get("shipment"));
    includeArchivedRef.current = hasDeepLink;
    load({ includeArchived: hasDeepLink });
    // Mount-only: this must run exactly once against the page's initial URL, matching legacy's
    // one-shot initWhenReady. Re-running on every searchParams/load identity change would refetch
    // needlessly and could re-trigger the deep-link resolve effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Section-collapse persistence: read once on mount (never during render, and wrapped in
  // try/catch exactly like legacy's loadCollapseState).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LD_COLLAPSE_KEY);
      if (raw) setCollapsedSections(JSON.parse(raw));
    } catch {
      // ignore -- sections just default to expanded
    }
  }, []);

  function toggleSection(key: string) {
    setCollapsedSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(LD_COLLAPSE_KEY, JSON.stringify(next));
      } catch {
        // best-effort persistence only
      }
      return next;
    });
  }

  // Notification deep link (?assignment=/?shipment=): resolve once the first load has settled.
  // Legacy opens the Shipping Info modal directly; this ports scroll-into-view + a timed
  // highlight instead (documented -b deviation). ?shipment= is resolved via
  // GET /v2/api/shipments?id= (quickwin-05) and then focused the same way.
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (loading || deepLinkHandledRef.current) return;
    deepLinkHandledRef.current = true;

    const assignmentParam = searchParams.get("assignment");
    const shipmentParam = searchParams.get("shipment");
    if (!assignmentParam && !shipmentParam) return;

    const focusAssignment = (id: string) => {
      const target = assignments.find((a) => a.id === id);
      if (target?.bay_id && view === "team") setSelectedBayId(target.bay_id);
      // The target row is very often outside the This Week filter (a notification deep link
      // typically points at an aged-off delivered load) -- without this, the highlight/scroll
      // below silently no-ops because the card never renders. Same intent as the
      // include_archived=1 fetch flag above.
      setShowAll(true);
      setHighlightedId(id);
      setTimeout(() => {
        document
          .querySelector(`[data-assignment-id="${id}"]`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 50);
      setTimeout(() => setHighlightedId(null), 2500);
    };

    if (assignmentParam && assignments.some((a) => a.id === assignmentParam)) {
      focusAssignment(assignmentParam);
    }
    if (!assignmentParam && shipmentParam) {
      (async () => {
        try {
          const res = await fetch(`/v2/api/shipments?id=${encodeURIComponent(shipmentParam)}`);
          const body = await res.json();
          const ship: any = res.ok && body?.ok && Array.isArray(body.data) ? body.data[0] : null;
          if (!ship?.job_id) return;
          // Prefer an exact load match when the shipment carries load_number (legacy parity).
          const match =
            (ship.load_number != null &&
              assignments.find((a) => a.job_id === ship.job_id && String(a.load_number) === String(ship.load_number))) ||
            assignments.find((a) => a.job_id === ship.job_id);
          if (match) focusAssignment(match.id);
        } catch {
          // unresolved -> land on the dashboard silently (legacy parity)
        }
      })();
    }
    // If unresolved (record truly gone, or a shipment with no matching load), land on the
    // dashboard with no error toast -- matches legacy.

    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("assignment");
      url.searchParams.delete("shipment");
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch {
      // best-effort URL cleanup only
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // Responsive default view, computed once on mount (never re-applied after a manual toggle --
  // this effect only ever runs once, on the empty-deps mount). Must run in an effect, not during
  // render, so SSR/CSR hydration never desyncs on window.matchMedia.
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setView("team");
  }, []);

  // Switching INTO Team View via the toolbar toggle always lands on the bay list (screen 1),
  // matching legacy's setLdView('bay') -- drillIntoBay/backToBayList are separate actions from
  // the toggle itself.
  function handleSetView(next: "overview" | "team") {
    setView(next);
    if (next === "team") setSelectedBayId(null);
  }

  function cardDraggable(a: DockAssignment): boolean {
    // Terminal statuses are never draggable
    if (["in_transit", "delivered", "archived"].includes(a.loading_status)) return false;
    // Yard cards use their explicit "Move back to bay" button instead
    if (a.location === "yard") return false;
    // Awaiting cards can only be dragged by managers (assigns to bay)
    if (a.loading_status === "awaiting" && !canManage) return false;
    return true;
  }

  function handleDragStart(a: DockAssignment, e: React.DragEvent) {
    e.dataTransfer.setData("text/plain", a.id);
    e.dataTransfer.effectAllowed = "move";
    setDraggingId(a.id);
  }

  function handleDragEnd() {
    setDraggingId(null);
    setDragOverTarget(null);
  }

  function handleDragOver(targetId: string, e: React.DragEvent) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverTarget(targetId);
  }

  async function handleDrop(targetId: string, e: React.DragEvent) {
    e.preventDefault();
    setDraggingId(null);
    setDragOverTarget(null);
    const assignmentId = e.dataTransfer.getData("text/plain");
    if (!assignmentId) return;
    await actions.moveAssignmentToTarget(assignmentId, targetId);
  }

  // --- Touch drag for Overview (PXXX-b) -----------------------------------------------------
  // HTML5 drag-and-drop (used above for mouse) has no touch equivalent, so this ports legacy's
  // initTouchDragForOverview + document-level touchmove/touchend by hand: a floating clone
  // follows the finger, elementFromPoint finds the bay column / awaiting queue under it, and
  // touchend reuses moveAssignmentToTarget -- the same PUT the mouse path uses. Team View stays
  // drag-free (legacy has no drag there either). Re-subscribed whenever `assignments`/`canManage`
  // change so the closures below never go stale.
  const touchDragIdRef = useRef<string | null>(null);
  const touchDragElRef = useRef<HTMLElement | null>(null);
  const touchCloneRef = useRef<HTMLElement | null>(null);
  const touchStartRef = useRef({ x: 0, y: 0 });
  const touchMovedRef = useRef(false);

  function handleCardTouchStart(a: DockAssignment, e: React.TouchEvent) {
    if (view !== "overview") return;
    if (!cardDraggable(a)) return;
    if (e.touches.length !== 1) return;
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    touchDragIdRef.current = a.id;
    touchDragElRef.current = e.currentTarget as HTMLElement;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    touchMovedRef.current = false;
  }

  useEffect(() => {
    function onTouchMove(e: TouchEvent) {
      const dragEl = touchDragElRef.current;
      const dragId = touchDragIdRef.current;
      if (!dragEl || !dragId) return;
      const touch = e.touches[0];
      const dx = touch.clientX - touchStartRef.current.x;
      const dy = touch.clientY - touchStartRef.current.y;
      if (!touchMovedRef.current && Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      touchMovedRef.current = true;

      if (!touchCloneRef.current) {
        const clone = dragEl.cloneNode(true) as HTMLElement;
        clone.style.cssText = `position:fixed;z-index:10001;pointer-events:none;width:${dragEl.offsetWidth}px;opacity:0.9;box-shadow:0 1px 3px rgba(0,0,0,.15);`;
        document.body.appendChild(clone);
        touchCloneRef.current = clone;
        dragEl.style.opacity = "0.3";
        setDraggingId(dragId);
      }
      const clone = touchCloneRef.current;
      clone.style.left = `${touch.clientX - dragEl.offsetWidth / 2}px`;
      clone.style.top = `${touch.clientY - 20}px`;

      const elUnder = document.elementFromPoint(touch.clientX, touch.clientY);
      const bayCol = elUnder?.closest("[data-bay-drop-id]") as HTMLElement | null;
      const queueZone = canManage ? (elUnder?.closest("[data-queue-drop]") as HTMLElement | null) : null;
      setDragOverTarget(bayCol?.dataset.bayDropId ?? (queueZone ? "awaiting" : null));
    }

    async function onTouchEnd() {
      const dragId = touchDragIdRef.current;
      const dragEl = touchDragElRef.current;
      const moved = touchMovedRef.current;
      const target = dragOverTarget;

      if (touchCloneRef.current) {
        touchCloneRef.current.remove();
        touchCloneRef.current = null;
      }
      if (dragEl) dragEl.style.opacity = "1";
      touchDragIdRef.current = null;
      touchDragElRef.current = null;
      touchMovedRef.current = false;
      setDraggingId(null);
      setDragOverTarget(null);

      if (dragId && moved && target) {
        await actions.moveAssignmentToTarget(dragId, target);
      }
    }

    document.addEventListener("touchmove", onTouchMove, { passive: true });
    document.addEventListener("touchend", onTouchEnd);
    return () => {
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
    };
  }, [assignments, canManage, dragOverTarget]);
  // --------------------------------------------------------------------------------------------

  // 15s auto-refresh -- parity with legacy's setInterval(loadDashboard, 15000), so the board stays
  // live across operators. Only re-runs load(); search/sort/view/showAll/collapse state is never
  // touched. A tick is skipped while the tab is hidden, a drag is in flight, any modal is open, or
  // a card's trailer input has focus (so a refetch never lands mid-edit). Current values are read
  // through a ref so the interval itself is created once.
  const pollBlockedRef = useRef(false);
  useEffect(() => {
    pollBlockedRef.current = draggingId !== null || actions.anyModalOpen;
  });
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (pollBlockedRef.current || touchDragIdRef.current) return;
      const active = document.activeElement;
      if (active?.tagName === "INPUT" && active.closest("[data-assignment-id]")) return;
      load({ includeArchived: includeArchivedRef.current });
    }, 15000);
    return () => clearInterval(timer);
  }, [load]);

  function matchesSearch(a: DockAssignment): boolean {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return [a.invoice_number, a.customer, a.po_number].some((v) => String(v || "").toLowerCase().includes(q));
  }

  // Port of legacy's ldOverviewSet: a non-empty search bypasses the This Week filter entirely.
  // This working set feeds Team View as well (PXXX-b's own spec, deliberately deviating from
  // legacy, where Team View reads unfiltered allAssignments -- see CHANGELOG.md).
  const searching = searchTerm.trim().length > 0;
  // dock-06: `set` is search-only. Bays, Yard, In Transit and Team View read it directly, so
  // anything physically on the dock always shows regardless of ship date. The This Week toggle
  // bounds only the Awaiting queue and Delivered history (inWeekScope below).
  const set = assignments.filter((a) => matchesSearch(a));
  const inWeekScope = (a: DockAssignment) => searching || showAll || inCurrentWeek(a.ship_date);

  const awaiting = sortAssignments(
    set.filter((a) => a.loading_status === "awaiting" && inWeekScope(a)),
    sortOrder
  );
  const yard = sortAssignments(
    set.filter(
      (a) => a.location === "yard" && a.loading_status !== "in_transit" && a.loading_status !== "delivered"
    ),
    sortOrder
  );
  const transit = sortAssignments(
    set.filter((a) => a.loading_status === "in_transit"),
    sortOrder
  );
  const delivered = sortAssignments(
    set.filter((a) => a.loading_status === "delivered" && inWeekScope(a)),
    sortOrder
  );

  function renderCard(a: DockAssignment, extraProps?: { showArchive?: boolean }) {
    const isDraggableCard = cardDraggable(a);
    return (
      <DockAssignmentCard
        key={a.id}
        a={a}
        {...cardHandlers}
        {...extraProps}
        isDragging={draggingId === a.id}
        draggable={isDraggableCard}
        highlighted={highlightedId === a.id}
        density="compact"
        onCardDragStart={(e) => handleDragStart(a, e)}
        onCardDragEnd={handleDragEnd}
        onCardTouchStart={isDraggableCard ? (e) => handleCardTouchStart(a, e) : undefined}
      />
    );
  }

  if (redirectingToDock) return null;

  return (
    <div className="min-h-screen flex flex-col bg-bg">
      <PlatformHeader
        userName={userName}
        isAdmin={isAdmin}
        permissions={permissions}
        title="Loading Dashboard"
        currentPath="/v2/logistics/loading"
      />

      <div className="flex-1 w-full px-4 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <h1 className="text-xl font-semibold text-text">Loading dashboard</h1>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex rounded border border-[var(--input-border)] overflow-hidden">
              <button
                type="button"
                onClick={() => handleSetView("overview")}
                className="h-8 px-3.5 text-xs font-semibold cursor-pointer transition-colors"
                style={
                  view === "overview"
                    ? { background: "var(--accent)", color: "var(--bg)" }
                    : { background: "var(--surface)", color: "var(--muted)" }
                }
              >
                Overview
              </button>
              <button
                type="button"
                onClick={() => handleSetView("team")}
                className="h-8 px-3.5 text-xs font-semibold cursor-pointer transition-colors"
                style={
                  view === "team"
                    ? { background: "var(--accent)", color: "var(--bg)" }
                    : { background: "var(--surface)", color: "var(--muted)" }
                }
              >
                Loading Team View
              </button>
              {/* dock-11: Bay Pair links to the full-screen Dock Tablet page (a plain anchor = full
                  load, so its light mode applies; /v2/dock restores the device's saved pair itself). */}
              <a
                href="/v2/dock"
                className="h-8 px-3.5 text-xs font-semibold cursor-pointer transition-colors inline-flex items-center"
                style={{ background: "var(--surface)", color: "var(--muted)" }}
              >
                Bay Pair
              </a>
            </div>
            {view === "team" && selectedBayId !== null && (
              <select
                value={selectedBayId}
                onChange={(e) => setSelectedBayId(e.target.value)}
                className="h-8 px-2.5 rounded border border-[var(--input-border)] bg-[var(--card-bg)] text-text text-xs"
              >
                {bays.map((b) => (
                  <option key={b.id} value={b.id}>
                    Bay {b.bay_number}
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="INV#, customer, or PO"
              autoComplete="off"
              className="h-8 px-2.5 rounded border border-[var(--input-border)] bg-[var(--card-bg)] text-text text-xs"
              style={{ minWidth: 180 }}
            />
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="h-8 px-3 rounded border border-[var(--input-border)] bg-[var(--card-bg)] text-text text-xs font-semibold cursor-pointer hover:bg-[var(--surface-2)] transition-colors"
            >
              {showAll ? "Show all" : "This week"}
            </button>
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as LdSortOrder)}
              className="h-8 px-2.5 rounded border border-[var(--input-border)] bg-[var(--card-bg)] text-text text-xs cursor-pointer"
            >
              <option value="inv_asc">INV# ↑</option>
              <option value="inv_desc">INV# ↓</option>
              <option value="date_asc">Date added</option>
            </select>
            {canManage && (
              <button
                type="button"
                onClick={() => actions.openPullJob()}
                className="min-h-[44px] px-3.5 rounded bg-[var(--primary-bg)] text-[var(--primary-text)] text-xs font-semibold cursor-pointer hover:opacity-90 transition-opacity"
              >
                + Pull Job
              </button>
            )}
          </div>
        </div>

        {loadError && (
          <div className="rounded border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-sm px-4 py-3">
            {loadError}
            <button type="button" onClick={() => load()} className="ml-3 underline cursor-pointer">
              Retry
            </button>
          </div>
        )}
        {actionError && (
          <div className="rounded border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-sm px-4 py-3">
            {actionError}
          </div>
        )}

        {/* skel-01: first load only (the 15 s poll never sets loading again); an error wins. */}
        {showSkel && <DockBoardSkeleton />}

        {!loading && !loadError && view === "team" && (
          <TeamView
            bays={bays}
            assignments={set}
            sortOrder={sortOrder}
            selectedBayId={selectedBayId}
            onSelectBay={setSelectedBayId}
            cardHandlers={cardHandlers}
            highlightedId={highlightedId}
          />
        )}

        {!loading && !loadError && view === "overview" && (
          <>
            <section className="space-y-2">
              <h2
                onClick={() => toggleSection("awaiting")}
                className={`${SECTION_H2} cursor-pointer select-none flex items-center gap-2`}
              >
                <span aria-hidden="true">{collapsedSections.awaiting ? "▸" : "▾"}</span>
                Awaiting trailer assignment
              </h2>
              {!collapsedSections.awaiting && (
                <div
                  data-queue-drop="true"
                  className={`space-y-2 rounded p-2 transition-colors ${
                    draggingId && canManage
                      ? dragOverTarget === "awaiting"
                        ? "border-2 border-dashed border-[var(--primary-bg)] bg-[var(--primary-bg)]/5"
                        : "border-2 border-dashed border-[var(--line)]"
                      : "border-2 border-transparent"
                  }`}
                  onDragOver={draggingId && canManage ? (e) => handleDragOver("awaiting", e) : undefined}
                  onDragLeave={draggingId && canManage ? () => setDragOverTarget(null) : undefined}
                  onDrop={draggingId && canManage ? (e) => handleDrop("awaiting", e) : undefined}
                >
                  {awaiting.length === 0 ? (
                    <p className="text-sm text-text-faint px-1">Nothing waiting on a bay.</p>
                  ) : (
                    <div className={TILE_GRID}>
                      {awaiting.map((a) => (
                        <div key={a.id} className="min-w-0">
                          {renderCard(a)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h2 className={SECTION_H2}>Bays</h2>
              {bays.length === 0 ? (
                <div className={ROW_INSET}>
                  <p className="text-sm text-text-faint px-1">No bays configured.</p>
                </div>
              ) : (
                <div className={ROW_INSET}>
                  <div className={TILE_GRID}>
                    {bays.map((bay) => {
                      const bayAssignments = sortAssignments(
                        set.filter((a) => a.bay_id === bay.id && BAY_ACTIVE_STATUSES.includes(a.loading_status)),
                        sortOrder
                      );
                      const isDragOver = dragOverTarget === bay.id;
                      return (
                        <div
                          key={bay.id}
                          data-bay-drop-id={bay.id}
                          className={`rounded border flex flex-col min-w-0 transition-colors ${
                            draggingId
                              ? isDragOver
                                ? "border-2 border-dashed border-[var(--primary-bg)] bg-[var(--primary-bg)]/5"
                                : "border-2 border-dashed border-[var(--line)] bg-[var(--surface-2)]/50"
                              : "border-[var(--line)] bg-[var(--surface-2)]"
                          }`}
                          onDragOver={draggingId ? (e) => handleDragOver(bay.id, e) : undefined}
                          onDragLeave={draggingId ? () => setDragOverTarget(null) : undefined}
                          onDrop={draggingId ? (e) => handleDrop(bay.id, e) : undefined}
                        >
                          <div className="p-2 border-b border-[var(--line)] text-center font-bold text-sm text-text">
                            Bay {bay.bay_number}
                          </div>
                          <div
                            className={`p-2 space-y-1.5${bayAssignments.length === 0 ? " flex flex-col" : ""}`}
                            style={{ minHeight: BAY_BODY_MIN_H }}
                          >
                            {bayAssignments.length === 0 ? (
                              <p className="text-xs text-text-faint text-center my-auto">Empty</p>
                            ) : (
                              bayAssignments.map((a) => (
                                <div key={a.id}>{renderCard(a)}</div>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h2
                onClick={() => toggleSection("yard")}
                className={`${SECTION_H2} cursor-pointer select-none flex items-center gap-2`}
              >
                <span aria-hidden="true">{collapsedSections.yard ? "▸" : "▾"}</span>
                Yard
              </h2>
              {!collapsedSections.yard && (
                <div className={ROW_INSET}>
                  {yard.length === 0 ? (
                    <p className="text-sm text-text-faint px-1">No trailers in the yard.</p>
                  ) : (
                    <div className={TILE_GRID}>
                      {yard.map((a) => (
                        <div key={a.id} className="min-w-0">
                          {renderCard(a)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h2
                onClick={() => toggleSection("transit")}
                className={`${SECTION_H2} cursor-pointer select-none flex items-center gap-2`}
              >
                <span aria-hidden="true">{collapsedSections.transit ? "▸" : "▾"}</span>
                In transit
              </h2>
              {!collapsedSections.transit && (
                <div className={ROW_INSET}>
                  {transit.length === 0 ? (
                    <p className="text-sm text-text-faint px-1">Nothing in transit.</p>
                  ) : (
                    <div className={TILE_GRID}>
                      {transit.map((a) => (
                        <div key={a.id} className="min-w-0">
                          {renderCard(a)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h2
                onClick={() => toggleSection("delivered")}
                className={`${SECTION_H2} cursor-pointer select-none flex items-center gap-2`}
              >
                <span aria-hidden="true">{collapsedSections.delivered ? "▸" : "▾"}</span>
                Delivered
              </h2>
              {!collapsedSections.delivered && (
                <div className={ROW_INSET}>
                  {delivered.length === 0 ? (
                    <p className="text-sm text-text-faint px-1">Nothing delivered yet.</p>
                  ) : (
                    <div className={TILE_GRID}>
                      {delivered.map((a) => (
                        <div key={a.id} className="min-w-0">
                          {renderCard(a, { showArchive: true })}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      <DockModalHost
        modals={actions.modals}
        bays={bays}
        assignments={assignments}
        pullJobDefaultBayId={view === "team" && selectedBayId !== null ? selectedBayId : null}
        onReload={() => load()}
      />
    </div>
  );
}

// skel-01: first-load skeleton — the Awaiting row, then six bay columns with 2-3 compact cards each
// (COMPACT_CARD_H, inside the same BAY_BODY_MIN_H body as the real bays).
function DockBoardSkeleton() {
  return (
    <SkelRegion label="Loading dock board…" className="space-y-5">
      <section className="space-y-2">
        <div className="px-2.5 h-4 flex items-center">
          <SkelBar w={180} h={10} />
        </div>
        <div className={ROW_INSET}>
          <SkelCards count={2} h={COMPACT_CARD_H} className={TILE_GRID} />
        </div>
      </section>
      <section className="space-y-2">
        <div className="px-2.5 h-4 flex items-center">
          <SkelBar w={48} h={10} />
        </div>
        <div className={ROW_INSET}>
          <div className={TILE_GRID}>
            {[2, 3, 2, 2, 3, 2].map((n, i) => (
              <div key={i} className="rounded border border-[var(--line)] bg-[var(--surface-2)] flex flex-col min-w-0">
                <div className="p-2 border-b border-[var(--line)] flex justify-center h-[37px] items-center">
                  <SkelBar w={52} h={12} />
                </div>
                <div className="p-2" style={{ minHeight: BAY_BODY_MIN_H }}>
                  <SkelCards count={n} h={COMPACT_CARD_H} className="space-y-1.5" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </SkelRegion>
  );
}
