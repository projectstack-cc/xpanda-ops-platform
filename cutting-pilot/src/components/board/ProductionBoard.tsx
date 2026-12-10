"use client";
// src/components/board/ProductionBoard.tsx
// P439 — Job Board (/v2/board) consuming GET /v2/api/board.
//   1. Clicking a row (anywhere but its status chip / print button) — opens OrderPanel (jbr-01): docked
//      beside the list on lg+, full screen below. Archived/shipped orders open view-only.
//   2. The panel's "Full edit in Orders →" (jbr-05) — goes to /v2/orders?edit=<id>&from=board; the Orders
//      desk opens its OrderEditModal and returns to /v2/board?job=<id> when it closes. (jbr-04 removed
//      the row's Edit button; jbr-05 removed the board's own OrderEditModal mount.)
// jbr-04 — the day tables became lists (LinkedListGroups): a CSS-grid row on md+ (priority stripe,
//   customer, ship-to, lines, crew, status chip + print), a card below md. The customer name is a real
//   button, so every row is keyboard-reachable. lgx-c-04: it is no longer stretched over the row (that
//   ::after overlay hid the cells' title tooltips); a click elsewhere on the <li> opens the panel instead,
//   a mouse convenience duplicating the button (lib/rowClick: not on the chip, print button or other
//   controls, not after a drag-selection).
// board-ui-01: renamed "Job Board" (legacy parity) and rebuilt on the shared dashboard kit to
// mirror /v2/logistics — title block, StatTile status cards, toolbar (List/Calendar, week
// selector, search, status filter), and day-grouped tables. Filtering is client-side, list only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Loader2, Printer, RefreshCw, X } from "lucide-react";
import PlatformHeader from "@/components/PlatformHeader";
import DashboardToolbar from "@/components/dashboard/DashboardToolbar";
import ViewModeToggle from "@/components/dashboard/ViewModeToggle";
import WeekSelector from "@/components/dashboard/WeekSelector";
import SearchInput from "@/components/dashboard/SearchInput";
import FilterSelect from "@/components/dashboard/FilterSelect";
import DayGroupHeader from "@/components/dashboard/DayGroupHeader";
import { getMondayForOffset, toIsoDate, weekRange } from "@/lib/week";
import StatusCards, { type StatusBucket } from "./StatusCards";
import StatusModal from "./StatusModal";
import OrderPanel from "./OrderPanel";
import { useShellTop } from "@/components/panel/useShellTop";
import BolViewerModal from "@/components/logistics/BolViewerModal";
import CalendarView from "./CalendarView";
import type { AssignableUser } from "./JobAssigneeChips";
import LinkedListGroups from "@/components/linked/LinkedListGroups";
import StopChip from "@/components/StopChip";
import { PriorityBadge, STATUS_VARIANTS, priorityTone } from "./badges";
import StatusChipMenu from "./StatusChipMenu";
import LinePills from "./LinePills";
import { PROCESSES, type JobProcess } from "@/lib/processes";
import { splitDaysLabel } from "@/lib/board/splitDays";
import { BOARD_ACTIVE_STATUSES } from "@/lib/board/statusOptions";
import { boardPermissions } from "@/lib/board/permissions";
import { printCutList } from "@/lib/board/printCutList";
import { isOpenButtonClick, isRowOpenClick } from "@/lib/rowClick";
import { LiveLoadChip, liveTimeLabel } from "@/components/LiveLoadMarker";
import ChangeBanner from "@/components/changeAlerts/ChangeBanner";
import { useChangeAlerts } from "@/lib/changeAlerts/useChangeAlerts";
import { SkelBar, SkelDayHeader, SkelRegion, SkelTable } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";

export interface BoardJob {
  id: string;
  customer: string | null;
  po_number: string | null;
  invoice_number: string | null;
  status: string;
  priority: string | null;
  priority_level: number | null;
  ship_date: string | null;
  notes: string | null;
  cutting_instructions: string | null;
  packing_instructions: string | null;
  ship_to_company: string | null;
  ship_to_attention: string | null;
  ship_to_street: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  ship_to_zip: string | null;
  in_cutting: boolean;
  is_loading: boolean;
  assignees: string[];
  processes: JobProcess[];
  // jb-06: trailer-group candidates in the edit modal (legacy filter needs it).
  trailer_group_id: string | null;
  trailer_stop?: number | null; // stops-03
  // board-search-01: true when archived_at is set (only search results can be archived).
  is_archived?: boolean;
  // live-01: live-load flags + load count (lib/logistics/liveLoad.ts).
  live_load?: boolean;
  live_loads?: number[];
  /** live-03: arrival display per live load. */
  live_times?: Record<number, string>;
  load_count?: number | null;
  /** ship-days-01: each load's ship day (the schedule's day, mirrored onto loading_assignments). */
  load_days?: { load_number: number; day: string }[];
}

// live-02: "partial" = some but not all of the order's loads are live → the chip names them.
function partialLiveLoads(job: Pick<BoardJob, "live_loads" | "load_count">): number[] | undefined {
  const loads = job.live_loads ?? [];
  return loads.length > 0 && loads.length < Math.max(Number(job.load_count) || 1, 1) ? loads : undefined;
}

interface BoardResponse {
  jobs: BoardJob[];
  counts: { open: number; cutting: number; loading: number };
}

interface ProductionBoardProps {
  userName: string;
  isAdmin: boolean;
  permissions: Record<string, { view?: boolean; edit?: boolean }>;
}

// The only statuses GET /v2/api/board returns.
const BOARD_STATUS_OPTIONS = ["not_started", "in_production", "done", "loading"].map((value) => ({
  value,
  label: STATUS_VARIANTS[value].label,
}));

// quickwin-02: cutting-line filter. Process names are data values — never translate/rename them.
const BOARD_LINE_OPTIONS = [
  { value: "__none__", label: "No lines assigned" },
  ...PROCESSES.map((p) => ({ value: p.name, label: p.name })),
];

// jbr-04: row grid (md+). The actions cell has a fixed width so every row's columns — and its print
// button — line up whatever the status chip's width.
const ROW_GRID =
  "grid-cols-[6px_minmax(0,2.2fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] items-center gap-3";
const ACTIONS_W = "w-[11.5rem]";

function cityLine(job: BoardJob): string {
  return job.ship_to_city ? `${job.ship_to_city}${job.ship_to_state ? `, ${job.ship_to_state}` : ""}` : "";
}
function loadsLabel(job: BoardJob): string {
  const n = Math.max(Number(job.load_count) || 1, 1);
  return `${n} ${n === 1 ? "load" : "loads"}`;
}

function isOpenStatus(status: string) {
  return status === "not_started" || status === "in_production";
}

// board-search-01: archived/shipped search results are view-only (no Edit; the panel opens read-only).
function isReadOnlyJob(job: BoardJob) {
  return !!job.is_archived || !BOARD_ACTIVE_STATUSES.has(job.status);
}

export default function ProductionBoard({ userName, isAdmin, permissions }: ProductionBoardProps) {
  const [data, setData] = useState<BoardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeBucket, setActiveBucket] = useState<StatusBucket | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [panelId, setPanelId] = useState<string | null>(null);
  // Bumped when the open order changed elsewhere (a row status chip), so the panel reloads it.
  const [panelRefresh, setPanelRefresh] = useState(0);
  const [bolJobId, setBolJobId] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([]);
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  // jbr-04: row print buttons — busy per job id, one dismissible error line above the list.
  const [printingIds, setPrintingIds] = useState<Set<string>>(() => new Set());
  const [printError, setPrintError] = useState<string | null>(null);
  const { canChangeStatus } = boardPermissions(isAdmin, permissions);
  // jbr-01: on lg+ the board is an app shell (list + docked panel scroll on their own). Anything the
  // layout renders above it in flow (the "Testing as …" strip) is subtracted, so the panel footer stays on screen.
  // lgx-c-01: the measuring effect is the shared useShellTop hook (sets --shell-top).
  const rootRef = useShellTop();
  // jbr-02: the panel derives every edit flag from isAdmin + permissions (lib/board/permissions.ts).
  // While one of its sections has unsaved changes, leaving it (another row, a calendar order, ✕ / Back)
  // waits for its "Discard unsaved changes?" answer.
  const [panelDirty, setPanelDirty] = useState(false);
  const [leaveAction, setLeaveAction] = useState<(() => void) | null>(null);
  // chg-02: open production change warnings (polled 60 s) → sticky banner, row "Changed" markers, and
  // the panel's Changes section. A banner click bumps changesScroll so the panel scrolls to Changes.
  const changeAlerts = useChangeAlerts("production");
  const [changesScroll, setChangesScroll] = useState(0);
  const changesSeq = useRef(0); // monotonic, so a repeat request is never mistaken for one already handled

  // Week offset: 0 = This Week (default), 1 = Next Week, null = Show All — logistics parity.
  const [weekOffset, setWeekOffset] = useState<number | null>(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [lineFilter, setLineFilter] = useState("");
  // board-search-01: archived/shipped matches from GET /v2/api/board/search (debounced 300 ms).
  const [archivedResults, setArchivedResults] = useState<BoardJob[]>([]);
  const [archivedTruncated, setArchivedTruncated] = useState(false);
  // Set when a status-modal pick targets a row that wasn't rendered; scrolled to after re-render.
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);

  const activeWeekInfo = useMemo(() => {
    if (weekOffset === null) return null;
    return getMondayForOffset(weekOffset);
  }, [weekOffset]);

  // skel-01: skeleton on the first load only (refreshes keep the rows); an error always wins.
  const firstLoad = loading && !data && !error;
  const showSkel = useShowSkeleton(firstLoad);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/board");
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || "Couldn't load the board.");
        return;
      }
      setError(null);
      setData({ jobs: json.jobs ?? [], counts: json.counts ?? { open: 0, cutting: 0, loading: 0 } });
    } catch {
      setError("Network error — couldn't reach the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // board-search-01: debounced server search for archived/shipped jobs. AbortController drops
  // stale responses; clearing the query (or < 2 chars) clears the results.
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setArchivedResults([]);
      setArchivedTruncated(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/v2/api/board/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const json = await res.json();
        if (ctrl.signal.aborted) return;
        if (!res.ok || !json.ok) {
          setArchivedResults([]);
          setArchivedTruncated(false);
          return;
        }
        setArchivedResults(json.jobs ?? []);
        setArchivedTruncated(!!json.truncated);
      } catch {
        // Aborted or network error — the active-job search still works client-side.
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [searchQuery]);

  // jb-01: deep link — /v2/board?job=<id> opens that job's order panel. Uses the panel's own
  // GET /v2/api/board/:id fetch, so it works even when the job is outside the current week,
  // filtered out, or archived. The param is stripped so a refresh/back doesn't reopen.
  useEffect(() => {
    const url = new URL(window.location.href);
    const jobParam = url.searchParams.get("job");
    if (!jobParam) return;
    setPanelId(jobParam);
    url.searchParams.delete("job");
    window.history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash);
  }, []);

  // Lazy, cached once — the assignable-users list rarely changes within a session.
  async function ensureAssignableUsers() {
    if (assignableUsers.length > 0) return;
    try {
      const res = await fetch("/api/assignable-users");
      const data = await res.json();
      if (res.ok && data.ok) setAssignableUsers(data.users || []);
    } catch {
      // Non-fatal — the panel still allows removing existing assignees without this list.
    }
  }

  function requestLeave(next: () => void) {
    if (panelDirty) setLeaveAction(() => next);
    else next();
  }

  function openPanel(jobId: string) {
    if (jobId === panelId) return;
    requestLeave(() => {
      setPanelRefresh(0);
      setPanelId(jobId);
    });
  }

  // chg-02: banner row → the order's panel (through the jbr-02 dirty guard) scrolled to Changes. The
  // panel loads the order itself, so orders outside the current week / filters open the same way.
  function openFromBanner(jobId: string) {
    if (jobId === panelId) {
      setChangesScroll(++changesSeq.current);
      return;
    }
    requestLeave(() => {
      setPanelRefresh(0);
      setPanelId(jobId);
      setChangesScroll(++changesSeq.current);
    });
  }

  // Board reload after a save / refresh also re-reads the warnings (a Lines save records one at once).
  function reloadAll() {
    load();
    void changeAlerts.refresh();
  }

  async function handlePrint(job: BoardJob) {
    if (printingIds.has(job.id)) return;
    setPrintError(null);
    setPrintingIds((prev) => new Set(prev).add(job.id));
    try {
      // Same default as the panel's checkbox: no chunk breakdown.
      await printCutList(job.id);
    } catch (e: any) {
      console.error("Cut list print failed:", e);
      setPrintError(`Couldn't print the cut list for ${job.customer || "this order"}: ${e?.message || "unknown error"}`);
    } finally {
      setPrintingIds((prev) => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
    }
  }

  // Row status chip saved: refresh the board, and the panel when it shows this order (unless the
  // panel has unsaved edits — reloading it would drop them).
  function handleRowStatusSaved(jobId: string) {
    load();
    if (jobId === panelId && !panelDirty) setPanelRefresh((n) => n + 1);
  }

  function renderRow(job: BoardJob) {
    const tone = priorityTone(job.priority, job.priority_level);
    const selected = panelId === job.id;
    const split = splitDaysLabel(job);
    const city = cityLine(job);
    const crew = job.assignees.length ? job.assignees.join(", ") : null;
    const readOnly = isReadOnlyJob(job);
    const busy = printingIds.has(job.id);
    const changed = (changeAlerts.byJobId.get(job.id)?.lines.length ?? 0) > 0;
    const openLabel = `Open order ${job.customer || "Untitled order"}, INV ${job.invoice_number || "none"}`;
    const openBtn = (cls: string) => (
      <button
        type="button"
        onClick={(e) => {
          if (isOpenButtonClick(e)) openPanel(job.id);
        }}
        aria-label={openLabel}
        title={job.customer || undefined}
        className={`jbr-open block w-full min-w-0 truncate text-left text-text cursor-pointer select-text focus-visible:outline-none ${cls}`}
      >
        {job.customer || "—"}
      </button>
    );
    const markers = (
      <>
        <StopChip stop={job.trailer_stop} />
        {job.live_load && <LiveLoadChip loads={partialLiveLoads(job)} time={liveTimeLabel(job.live_times, job.live_loads)} />}
        {/* chg-02: open production change warnings on this order. */}
        {changed && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold whitespace-nowrap bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]">
            <AlertTriangle size={12} aria-hidden="true" />
            Changed
          </span>
        )}
        {/* board-search-01: archived marker (shipped already reads "Shipped" on the status chip). */}
        {job.is_archived && (
          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap bg-[var(--ghost-bg)] text-[var(--text-muted)] border border-[var(--border)]">
            Archived
          </span>
        )}
      </>
    );
    const chip = (
      <div className="relative z-10">
        <StatusChipMenu
          jobId={job.id}
          status={job.status}
          canChangeStatus={canChangeStatus}
          readOnly={readOnly}
          align="right"
          onSaved={() => handleRowStatusSaved(job.id)}
        />
      </div>
    );
    const priorityText = tone.key !== "normal" && <span className="sr-only">Priority: {tone.label}</span>;
    return (
      // Mouse convenience: duplicates the open button (lib/rowClick skips controls and drag-selections).
      <li
        ref={(el) => {
          rowRefs.current[job.id] = el;
        }}
        onClick={(e) => {
          if (isRowOpenClick(e)) openPanel(job.id);
        }}
        className={`relative cursor-pointer border-b border-[var(--line)] last:border-0 transition-colors hover:bg-[var(--ghost-bg)] has-[.jbr-open:focus-visible]:ring-2 has-[.jbr-open:focus-visible]:ring-inset has-[.jbr-open:focus-visible]:ring-[var(--brand)] has-[[aria-expanded=true]]:z-20 ${
          highlightedId === job.id || selected ? "bg-[var(--info-bg)]" : ""
        } ${selected ? "shadow-[inset_3px_0_0_var(--info-text)]" : ""} ${
          changed ? "outline outline-1 -outline-offset-1 outline-[var(--warn-border)]" : ""
        }`}
      >
        {/* md+: grid row */}
        <div className={`hidden md:grid ${ROW_GRID} px-3 py-2`}>
          <span aria-hidden="true" className={`self-stretch w-1.5 rounded-full ${tone.stripeCls}`} />
          <div className="min-w-0">
            {openBtn("text-sm font-semibold")}
            {priorityText}
            <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
              <span>
                {job.invoice_number ? `INV ${job.invoice_number}` : "No INV"} · {loadsLabel(job)}
              </span>
              {markers}
              {tone.key !== "normal" && <PriorityBadge priority={job.priority} priorityLevel={job.priority_level} />}
            </div>
            {split && (
              <div className="text-xs text-muted truncate" title={split}>
                {split}
              </div>
            )}
          </div>
          <div className="min-w-0 truncate text-sm text-muted">{city || "—"}</div>
          <div className="min-w-0">
            <LinePills processes={job.processes} />
          </div>
          <div className={`min-w-0 truncate text-sm ${crew ? "text-text" : "text-muted"}`} title={crew ?? undefined}>
            {crew ?? "Unassigned"}
          </div>
          <div className={`${ACTIONS_W} flex items-center justify-end gap-2 whitespace-nowrap`}>
            {chip}
            <button
              type="button"
              onClick={() => void handlePrint(job)}
              disabled={busy}
              aria-label={`Print cut list for ${job.customer || "this order"}`}
              title={`Print cut list for ${job.customer || "this order"}`}
              className="relative z-10 inline-flex items-center justify-center w-9 h-8 rounded-md border border-[var(--border)] bg-surface text-muted hover:text-text hover:bg-[var(--ghost-bg)] cursor-pointer disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
            >
              {busy ? (
                <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Printer size={15} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* below md: card (no print button — phones print from the panel footer) */}
        <div className="md:hidden pl-4 pr-3 py-2.5">
          <span aria-hidden="true" className={`absolute left-0 inset-y-0 w-1 ${tone.stripeCls}`} />
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 pt-1.5">
              {openBtn("text-[15px] font-semibold")}
              {priorityText}
              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted">
                <span>
                  {[job.invoice_number ? `INV ${job.invoice_number}` : "No INV", loadsLabel(job), city].filter(Boolean).join(" · ")}
                </span>
                {markers}
                {tone.key !== "normal" && <PriorityBadge priority={job.priority} priorityLevel={job.priority_level} />}
              </div>
            </div>
            {chip}
          </div>
          <div className="mt-1 flex items-center justify-between gap-3">
            <LinePills processes={job.processes} />
            <span className={`min-w-0 truncate text-xs ${crew ? "text-text" : "text-muted"}`}>{crew ?? "Unassigned"}</span>
          </div>
        </div>
      </li>
    );
  }

  // The panel's crew chips need the list however it was opened (row, calendar, deep link).
  useEffect(() => {
    if (panelId) ensureAssignableUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelId]);

  function bucketJobs(bucket: StatusBucket): BoardJob[] {
    if (!data) return [];
    if (bucket === "open") return data.jobs.filter((j) => isOpenStatus(j.status));
    if (bucket === "cutting") return data.jobs.filter((j) => j.in_cutting);
    return data.jobs.filter((j) => j.is_loading);
  }

  function scrollToAndHighlight(jobId: string) {
    const row = rowRefs.current[jobId];
    if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedId(jobId);
    window.setTimeout(() => setHighlightedId((cur) => (cur === jobId ? null : cur)), 2000);
  }

  function handleSelectFromModal(jobId: string) {
    setActiveBucket(null);
    if (rowRefs.current[jobId]) {
      scrollToAndHighlight(jobId);
      return;
    }
    // board-ui-01: the row is filtered out, in another week, or the calendar is showing — widen
    // the list to everything, then scroll once it has rendered.
    setSearchQuery("");
    setStatusFilter("");
    setLineFilter("");
    setWeekOffset(null);
    setView("list");
    setPendingScrollId(jobId);
  }

  useEffect(() => {
    if (!pendingScrollId) return;
    const jobId = pendingScrollId;
    const raf = window.requestAnimationFrame(() => {
      setPendingScrollId(null);
      scrollToAndHighlight(jobId);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingScrollId]);

  const bucketTitles: Record<StatusBucket, string> = {
    open: "Open jobs",
    cutting: "Cutting",
    loading: "Loading",
  };

  // Client-side list filtering: status → search → week. Show All keeps null ship dates.
  // board-search-01: an active search bypasses the week filter and merges in archived/shipped
  // results (before status/line/search, so those filters still apply; active rows win on id).
  const filteredJobs = useMemo(() => {
    if (!data) return [];
    let jobs = data.jobs;
    const q = searchQuery.trim().toLowerCase();
    if (q && archivedResults.length) {
      const activeIds = new Set(jobs.map((j) => j.id));
      jobs = jobs.concat(archivedResults.filter((j) => !activeIds.has(j.id)));
    }
    if (statusFilter) jobs = jobs.filter((j) => j.status === statusFilter);
    if (lineFilter === "__none__") jobs = jobs.filter((j) => j.processes.length === 0);
    else if (lineFilter) jobs = jobs.filter((j) => j.processes.some((p) => p.name === lineFilter));
    if (q) {
      jobs = jobs.filter((j) =>
        [
          j.customer,
          j.invoice_number,
          j.po_number,
          j.ship_to_company,
          j.ship_to_city,
          j.ship_to_state,
          j.assignees.join(" "),
          // board-lines-01: match line names + abbreviations ("BL", "Blue").
          j.processes.map((p) => `${p.name} ${PROCESSES.find((d) => d.name === p.name)?.abbr ?? ""}`).join(" "),
        ].some((v) => (v || "").toLowerCase().includes(q))
      );
    }
    if (weekOffset !== null && !q) {
      const { start, end } = weekRange(weekOffset);
      jobs = jobs.filter((j) => {
        const iso = toIsoDate(j.ship_date);
        return !!iso && iso >= start && iso <= end;
      });
    }
    return jobs;
  }, [data, archivedResults, statusFilter, lineFilter, searchQuery, weekOffset]);

  // Grouped by ship date; "No Date" last. Within a day, the API's order (priority_level DESC).
  const dayGroups = useMemo(() => {
    const map = new Map<string, BoardJob[]>();
    for (const j of filteredJobs) {
      const key = toIsoDate(j.ship_date) ?? "No Date";
      const list = map.get(key) ?? [];
      list.push(j);
      map.set(key, list);
    }
    const sortedKeys = Array.from(map.keys()).sort((a, b) => {
      if (a === "No Date") return 1;
      if (b === "No Date") return -1;
      return a.localeCompare(b);
    });
    return sortedKeys.map((dateKey) => ({ dateKey, jobs: map.get(dateKey) ?? [] }));
  }, [filteredJobs]);

  // jbr-01: GET /v2/api/board returns every non-archived job in an active status, so an order that is in
  // neither list (deep link) is archived or shipped — or the board hasn't loaded yet. View-only either way.
  // (GET /v2/api/board/:id has no archived flag to ask instead.)
  const panelJob = (data?.jobs ?? []).concat(archivedResults).find((x) => x.id === panelId);

  return (
    <div
      ref={rootRef}
      className="min-h-screen lg:min-h-0 lg:h-[calc(100dvh-var(--shell-top,0px))] flex flex-col bg-bg text-text"
    >
      <PlatformHeader userName={userName} isAdmin={isAdmin} permissions={permissions} title="Job board · v2" currentPath="/v2/board" />

      {/* jbr-01: on lg+ the list and the docked order panel scroll independently under the header. */}
      <div className="flex-1 lg:flex lg:min-h-0">
      <div className="min-w-0 lg:flex-1 lg:overflow-y-auto">
      <div className="w-full max-w-screen-2xl mx-auto px-4 py-6 space-y-5">
        {/* chg-02: sticky change-warning banner (nothing when there are no open production warnings). The
            bg-bg band keeps scrolled rows from showing through the dark theme's translucent --warn-bg. */}
        <ChangeBanner
          jobs={changeAlerts.jobs}
          title={(n) => `${n} ${n === 1 ? "order" : "orders"} changed: check before cutting`}
          onOpen={openFromBanner}
          className="sticky top-0 z-20 -my-2 py-2 bg-bg"
        />
        {/* Title */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-text">Job Board</h1>
            <p className="text-xs text-muted">Track orders from intake through production to loading</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={reloadAll}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-surface text-muted hover:text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer"
              title="Refresh"
              aria-label="Refresh board"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {/* skel-01: the tiles stay in place on the first load (skeleton counts), so nothing jumps. */}
        {(data || firstLoad) && (
          <div className={!data && !showSkel ? "skel-wait" : undefined}>
            <StatusCards counts={data?.counts} onSelect={setActiveBucket} loading={!data} />
          </div>
        )}

        {/* Toolbar: View Switcher, Week Controls, Search & Filter */}
        <DashboardToolbar
          left={
            <>
              <ViewModeToggle value={view} onChange={setView} />
              {view === "list" && (
                <WeekSelector weekOffset={weekOffset} onChange={setWeekOffset} label={activeWeekInfo?.label} />
              )}
            </>
          }
          right={
            <>
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search customer, INV#, PO#, ship-to, assignee…"
              />
              <FilterSelect
                value={statusFilter}
                onChange={setStatusFilter}
                allLabel="All Statuses"
                options={BOARD_STATUS_OPTIONS}
              />
              <FilterSelect
                value={lineFilter}
                onChange={setLineFilter}
                allLabel="All Lines"
                options={BOARD_LINE_OPTIONS}
              />
            </>
          }
        />

        {/* board-search-01: search scope feedback */}
        {view === "list" && searchQuery.trim() && (weekOffset !== null || archivedTruncated) && (
          <div className="-mt-2 space-y-0.5 text-xs text-muted">
            {weekOffset !== null && <p>Searching all weeks + archived</p>}
            {archivedTruncated && <p>Showing first 100 archived matches — refine your search.</p>}
          </div>
        )}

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
          showSkel ? <BoardSkeleton view={view} /> : null
        ) : view === "calendar" ? (
          <CalendarView jobs={data?.jobs ?? []} onSelectJob={openPanel} />
        ) : (
          /* Daily Breakdown List View */
          <div className="space-y-6">
            {printError && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-2.5 text-sm text-[var(--warn-text)]"
              >
                <span>{printError}</span>
                <button
                  type="button"
                  onClick={() => setPrintError(null)}
                  aria-label="Dismiss print error"
                  className="-my-1 inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-md cursor-pointer hover:bg-[var(--ghost-bg)]"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
            {dayGroups.length === 0 ? (
              <div className="rounded-xl border border-[var(--card-border)] bg-surface p-12 text-center">
                <p className="text-sm font-medium text-text">No jobs found.</p>
                <p className="text-xs text-muted mt-1">
                  {searchQuery.trim()
                    ? "No matches in any week or in archived jobs. Try other keywords or clear the filters."
                    : weekOffset === 0
                    ? "No jobs are scheduled for this week. Switch to Next Week or Show All."
                    : "No jobs scheduled for this period."}
                </p>
                {(searchQuery || statusFilter || lineFilter || weekOffset !== 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setStatusFilter("");
                      setLineFilter("");
                      setWeekOffset(0);
                    }}
                    className="mt-4 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--border)] text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] cursor-pointer"
                  >
                    Reset to This Week
                  </button>
                )}
              </div>
            ) : (
              dayGroups.map(({ dateKey, jobs }) => (
                <div key={dateKey} className="space-y-2">
                  <DayGroupHeader dateKey={dateKey} count={jobs.length} noun={["job", "jobs"]} />

                  {/* jbr-04: day list (no overflow clipping, so the status menu can open past the edge). */}
                  <div className="rounded-xl border border-[var(--card-border)] bg-surface shadow-xs [&>*+*]:border-t [&>*+*]:border-t-[var(--line)]">
                    <div
                      className={`sr-only md:not-sr-only md:grid ${ROW_GRID} px-3 py-2 border-x-2 border-x-transparent bg-[var(--ghost-bg)] rounded-t-xl text-left text-xs font-semibold text-muted`}
                    >
                      <span />
                      <span>Customer</span>
                      <span>Ship-to</span>
                      <span>Lines</span>
                      <span>Crew</span>
                      <span className={ACTIONS_W} />
                    </div>
                    <LinkedListGroups rows={jobs} keyOf={(job) => job.id} renderRow={renderRow} />
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      </div>

      <OrderPanel
        jobId={panelId}
        onClose={() => requestLeave(() => setPanelId(null))}
        readOnly={panelJob ? isReadOnlyJob(panelJob) : true}
        isAdmin={isAdmin}
        permissions={permissions}
        assignableUsers={assignableUsers}
        boardJobs={data?.jobs ?? []}
        onChanged={reloadAll}
        onViewBol={setBolJobId}
        liveLoads={panelJob?.live_load ? partialLiveLoads(panelJob) ?? [] : null}
        loadDays={panelJob?.load_days}
        refreshKey={panelRefresh}
        onDirtyChange={setPanelDirty}
        leavePending={!!leaveAction}
        onLeaveConfirm={() => {
          const next = leaveAction;
          setLeaveAction(null);
          setPanelDirty(false);
          next?.();
        }}
        onLeaveCancel={() => setLeaveAction(null)}
        changeAlerts={panelId ? changeAlerts.byJobId.get(panelId) : undefined}
        changesScroll={changesScroll}
        onChangesScrolled={() => setChangesScroll(0)}
        onChangeAlertsChanged={() => void changeAlerts.refresh()}
      />
      </div>

      {activeBucket && (
        <StatusModal
          isOpen={!!activeBucket}
          onClose={() => setActiveBucket(null)}
          title={bucketTitles[activeBucket]}
          jobs={bucketJobs(activeBucket)}
          onSelectJob={handleSelectFromModal}
        />
      )}

      {/* The BOL viewer is z-50, above the panel's phone overlay (z-[45]). */}
      <BolViewerModal jobId={bolJobId} onClose={() => setBolJobId(null)} viewOnly onEdit={() => {}} />
    </div>
  );
}

// skel-01: first-load skeleton in the shape of the list (a day group: header + ROW_GRID table) or
// the md+ calendar (month bar + a 7-column grid of week cells; a stack of day cards on phones).
function BoardSkeleton({ view }: { view: "list" | "calendar" }) {
  if (view === "calendar") {
    return (
      <SkelRegion label="Loading jobs…" className="space-y-3">
        <div className="md:hidden space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="rounded-xl border border-[var(--card-border)] bg-surface p-3 space-y-2">
              <SkelBar w={120} h={14} />
              <SkelBar w="70%" h={10} />
            </div>
          ))}
        </div>
        <div className="hidden md:block space-y-3">
          <div className="flex items-center justify-center gap-3 py-2">
            <SkelBar w={36} h={36} className="rounded-lg" />
            <div className="min-w-[180px] h-7 flex items-center justify-center">
              <SkelBar w={140} h={18} />
            </div>
            <SkelBar w={36} h={36} className="rounded-lg" />
            <SkelBar w={64} h={36} className="rounded-lg" />
          </div>
          <div className="overflow-hidden rounded-xl border border-[var(--card-border)] bg-surface shadow-sm">
            <div className="grid grid-cols-7 border-b border-[var(--line)] bg-[var(--ghost-bg)] text-center text-xs font-semibold text-muted py-2">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 p-1">
              {Array.from({ length: 35 }, (_, i) => (
                <div key={i} className="min-h-[96px] rounded-md border border-[var(--line)] p-1 space-y-1.5">
                  <SkelBar w={18} h={10} />
                  {i % 3 !== 2 && <SkelBar w="85%" h={14} />}
                  {i % 4 === 1 && <SkelBar w="70%" h={14} />}
                </div>
              ))}
            </div>
          </div>
        </div>
      </SkelRegion>
    );
  }
  return (
    <SkelRegion label="Loading jobs…" className="space-y-6">
      {[6, 4].map((rows, g) => (
        <div key={g} className="space-y-2">
          <SkelDayHeader />
          <SkelTable
            rows={rows}
            cols={6}
            colWidths={["6px", "minmax(0,2.2fr)", "minmax(0,1.1fr)", "minmax(0,1.2fr)", "minmax(0,1fr)", "11.5rem"]}
            headers={["", "Customer", "Ship-to", "Lines", "Crew", ""]}
            headerClassName="py-2"
            rowH={58}
            mobileRowH={84}
          />
        </div>
      ))}
    </SkelRegion>
  );
}
