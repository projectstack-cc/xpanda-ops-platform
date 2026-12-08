"use client";
// src/components/board/ProductionBoard.tsx
// P439 — Job Board (/v2/board) consuming GET /v2/api/board. Two affordances per row:
//   1. Clicking a row — opens OrderPanel (jbr-01): docked beside the list on lg+, full screen below.
//      Read view plus the instant status, crew and shift edits. It replaced the row drop-down and the
//      View modal; archived/shipped orders open view-only.
//   2. Edit button (also the panel's Edit order) — opens OrderEditModal, the full in-place edit modal
//      (P439). Mirrors the legacy /jobs/ "Edit Job" modal and saves to PUT /v2/api/orders/:id.
// board-ui-01: renamed "Job Board" (legacy parity) and rebuilt on the shared dashboard kit to
// mirror /v2/logistics — title block, StatTile status cards, toolbar (List/Calendar, week
// selector, search, status filter), and day-grouped tables. Filtering is client-side, list only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import PlatformHeader from "@/components/PlatformHeader";
import DashboardToolbar from "@/components/dashboard/DashboardToolbar";
import ViewModeToggle from "@/components/dashboard/ViewModeToggle";
import WeekSelector from "@/components/dashboard/WeekSelector";
import SearchInput from "@/components/dashboard/SearchInput";
import FilterSelect from "@/components/dashboard/FilterSelect";
import DayGroupHeader from "@/components/dashboard/DayGroupHeader";
import { fmtShortDate, getMondayForOffset, toIsoDate, weekRange } from "@/lib/week";
import StatusCards, { type StatusBucket } from "./StatusCards";
import StatusModal from "./StatusModal";
import OrderPanel from "./OrderPanel";
import OrderEditModal from "./OrderEditModal";
import BolViewerModal from "@/components/logistics/BolViewerModal";
import CalendarView from "./CalendarView";
import type { AssignableUser } from "./JobAssigneeChips";
import LinkedTableGroups from "@/components/linked/LinkedTableGroups";
import StopChip from "@/components/StopChip";
import { JobStatusBadge, PriorityBadge, STATUS_VARIANTS } from "./badges";
import LinePills from "./LinePills";
import { PROCESSES, type JobProcess } from "@/lib/processes";
import { splitDaysLabel } from "@/lib/board/splitDays";
import { BOARD_ACTIVE_STATUSES } from "@/lib/board/statusOptions";
import { LiveLoadChip, liveTimeLabel } from "@/components/LiveLoadMarker";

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

const actionBtnClass =
  "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-surface text-xs font-semibold text-text hover:bg-[var(--ghost-bg)] cursor-pointer";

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
  // Bumped when the edit modal closes on the open order, so the panel reloads what was just saved.
  const [panelRefresh, setPanelRefresh] = useState(0);
  const [editId, setEditId] = useState<string | null>(null);
  const [bolJobId, setBolJobId] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([]);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  // jbr-01: on lg+ the board is an app shell (list + docked panel scroll on their own). Anything the
  // layout renders above it in flow (the "Testing as …" strip) is subtracted, so the panel footer stays on screen.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const top = Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY));
      el.style.setProperty("--board-top", `${top}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  // jbr-02: the panel derives every edit flag from isAdmin + permissions (lib/board/permissions.ts).
  // While one of its sections has unsaved changes, leaving it (another row, a calendar order, ✕ / Back,
  // this order's row Edit) waits for its "Discard unsaved changes?" answer.
  const [panelDirty, setPanelDirty] = useState(false);
  const [leaveAction, setLeaveAction] = useState<(() => void) | null>(null);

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

  function openEdit(jobId: string) {
    if (jobId === panelId) requestLeave(() => setEditId(jobId));
    else setEditId(jobId);
  }

  function closeEdit() {
    if (editId && editId === panelId) setPanelRefresh((n) => n + 1);
    setEditId(null);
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
      className="min-h-screen lg:min-h-0 lg:h-[calc(100dvh-var(--board-top,0px))] flex flex-col bg-bg text-text"
    >
      <PlatformHeader userName={userName} isAdmin={isAdmin} permissions={permissions} title="Job board · v2" currentPath="/v2/board" />

      {/* jbr-01: on lg+ the list and the docked order panel scroll independently under the header. */}
      <div className="flex-1 lg:flex lg:min-h-0">
      <div className="min-w-0 lg:flex-1 lg:overflow-y-auto">
      <div className="w-full max-w-screen-2xl mx-auto px-4 py-6 space-y-5">
        {/* Title */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-text">Job Board</h1>
            <p className="text-xs text-muted">Track orders from intake through production to loading</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-surface text-muted hover:text-text hover:bg-[var(--ghost-bg)] transition-colors cursor-pointer"
              title="Refresh"
              aria-label="Refresh board"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {data && <StatusCards counts={data.counts} onSelect={setActiveBucket} />}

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
        {loading && !data ? (
          <div className="rounded-xl border border-[var(--card-border)] bg-surface p-12 text-center text-sm text-muted">
            <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-muted" />
            Loading jobs…
          </div>
        ) : view === "calendar" ? (
          <CalendarView jobs={data?.jobs ?? []} onSelectJob={openPanel} />
        ) : (
          /* Daily Breakdown List View */
          <div className="space-y-6">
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

                  {/* Day Table */}
                  <div className="overflow-x-auto rounded-xl border border-[var(--card-border)] bg-surface shadow-xs">
                    <table className="w-full min-w-[900px] table-fixed text-sm">
                      <thead>
                        <tr className="border-b border-[var(--line)] bg-[var(--ghost-bg)] text-left text-xs font-semibold text-muted">
                          <th className="px-3.5 py-2.5 w-[19%]">Customer</th>
                          <th className="px-3.5 py-2.5 w-[13%]">Ship-to</th>
                          <th className="px-3.5 py-2.5 w-[10%]">Ship date</th>
                          <th className="px-3.5 py-2.5 w-[8%]">Priority</th>
                          <th className="px-3.5 py-2.5 w-[13%]">Assigned</th>
                          <th className="px-3.5 py-2.5 w-[12%]">Lines</th>
                          <th className="px-3.5 py-2.5 w-[10%]">Status</th>
                          {/* Fixed width so the Edit button never wraps. */}
                          <th className="px-3.5 py-2.5 w-[160px] text-right">Actions</th>
                        </tr>
                      </thead>
                      <LinkedTableGroups
                        rows={jobs}
                        colSpan={8}
                        keyOf={(job) => job.id}
                        renderRow={(job) => (
                          <>
                            <tr
                              ref={(el) => {
                                rowRefs.current[job.id] = el;
                              }}
                              className={`border-b border-[var(--line)] last:border-0 transition-colors cursor-pointer hover:bg-[var(--ghost-bg)] ${
                                highlightedId === job.id || panelId === job.id ? "bg-[var(--info-bg)]" : ""
                              } ${
                                panelId === job.id ? "[&>td:first-child]:shadow-[inset_3px_0_0_var(--info-text)]" : ""
                              }`}
                              onClick={() => openPanel(job.id)}
                            >
                              <td className="px-3 py-[8.8px] align-top">
                                <div className="font-medium text-text truncate">{job.customer || "—"}</div>
                                <div className="flex items-center gap-1 text-xs text-muted">
                                  {job.invoice_number ? `INV# ${job.invoice_number}` : "No INV#"}
                                  <StopChip stop={job.trailer_stop} className="ml-1" />
                                  {job.live_load && <LiveLoadChip loads={partialLiveLoads(job)} time={liveTimeLabel(job.live_times, job.live_loads)} className="ml-1" />}
                                </div>
                              </td>
                              <td className="px-3 py-[8.8px] align-top text-muted">
                                {job.ship_to_city ? `${job.ship_to_city}${job.ship_to_state ? `, ${job.ship_to_state}` : ""}` : "—"}
                              </td>
                              <td className="px-3 py-[8.8px] align-top text-muted tabular-nums">
                                {fmtShortDate(job.ship_date)}
                                {(() => {
                                  const split = splitDaysLabel(job);
                                  return split ? (
                                    <div className="text-xs text-muted mt-0.5" title={split}>
                                      {split}
                                    </div>
                                  ) : null;
                                })()}
                              </td>
                              <td className="px-3 py-[8.8px] align-top">
                                <PriorityBadge priority={job.priority} priorityLevel={job.priority_level} />
                              </td>
                              <td className="px-3 py-[8.8px] align-top text-muted">
                                {job.assignees.length ? job.assignees.join(", ") : "Unassigned"}
                              </td>
                              <td className="px-3 py-[8.8px] align-top">
                                <LinePills processes={job.processes} />
                              </td>
                              <td className="px-3 py-[8.8px] align-top">
                                <div className="flex flex-wrap items-center gap-1">
                                  <JobStatusBadge status={job.status} />
                                  {/* board-search-01: archived marker (shipped already reads "Shipped" in the status badge). */}
                                  {job.is_archived && (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap bg-[var(--ghost-bg)] text-[var(--text-muted)] border border-[var(--border)]">
                                      Archived
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-[8.8px] align-top text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-2 justify-end">
                                  {!isReadOnlyJob(job) && (
                                    <button type="button" onClick={() => openEdit(job.id)} className={actionBtnClass}>
                                      Edit
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          </>
                        )}
                      />
                    </table>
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
        onChanged={load}
        onViewBol={setBolJobId}
        onEditOrder={setEditId}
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

      {/* Both modals are z-50, above the panel's phone overlay (z-[45]). */}
      <BolViewerModal jobId={bolJobId} onClose={() => setBolJobId(null)} viewOnly onEdit={() => {}} />

      <OrderEditModal
        jobId={editId}
        onClose={closeEdit}
        onSaved={load}
        boardJobs={data?.jobs ?? []}
        isAdmin={isAdmin}
        permissions={permissions}
      />
    </div>
  );
}
