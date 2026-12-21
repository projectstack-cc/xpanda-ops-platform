// src/lib/home/manager.ts — home-02
// Data for the manager home's live panels (GET /v2/api/home/manager). Pure rules first (exercised by
// manager.selfcheck.ts), then the D1 loaders. Read-only throughout. Every source is an existing query, never a copy:
// - shipments: lib/logistics/shipmentList listSelect + NOT_ARCHIVED_PREDEPARTURE + loadDaysByJob, expanded per ship day
//   with splitDays.expandShipmentDays (the /v2/logistics list's split-day rows), live flags from
//   liveLoad.fetchLiveLoadByJob + entryLiveLoads, Marina from toLoadSheet.isSisterCompanyDelivery;
// - order changes: changeAlertsApi ON_SCHEDULE_SQL + openFilterSql (open for either team);
// - to enter: orders/deskDb.fetchUnmatchedScheduleRows + orders/desk.toEnterQueue (the Orders desk queue);
// - QB review: qb/review.listPendingRows("open") (the review-queue list query);
// - shift risk: cutting/shiftRiskJobs (the shift-risk alert's job set);
// - shift notes: home/me.loadUnviewedNotes; BOL email: logistics/bolEmail.fetchBolEmailCandidates.
// All dates are America/New_York; `now` is always passed in.
import type { D1Database } from "@cloudflare/workers-types";
import { ON_SCHEDULE_SQL, openFilterSql } from "@/lib/changeAlertsApi";
import { SHIFTS, T_MINUS_MIN, WORK_DAYS, etParts, type ShiftKey } from "@/lib/cutting/shiftRisk";
import { loadHcCounts } from "@/lib/cutting/hcCounts";
import {
  allByJobIds, cuttingFinished, jobsLastOn, loadCandidateJobs, loadLineCounts, type CandidateJob,
} from "@/lib/cutting/shiftRiskJobs";
import { parseAppointment } from "@/lib/deliveryTime";
import { formatClockMinutes, parseStoredUtc } from "@/lib/etDateTime";
import { loadUnviewedNotes } from "@/lib/home/me";
import { fetchBolEmailCandidates, nextShippingDateStr } from "@/lib/logistics/bolEmail";
import { entryLiveLoads, fetchLiveLoadByJob, isLiveLoadCarrier } from "@/lib/logistics/liveLoad";
import { NOT_ARCHIVED_PREDEPARTURE, listSelect, loadDaysByJob } from "@/lib/logistics/shipmentList";
import { expandShipmentDays } from "@/lib/logistics/splitDays";
import { isLoaded, isSisterCompanyDelivery } from "@/lib/logistics/toLoadSheet";
import { addDaysEt, toEnterQueue } from "@/lib/orders/desk";
import { fetchUnmatchedScheduleRows } from "@/lib/orders/deskDb";
import { listPendingRows } from "@/lib/qb/review";
import { issueWords, openDeliveryIssueSql } from "@/lib/logistics/driverTrack";

// ------------------------------------------------------------------------------------------------ types

export type ManagerShift = "1st" | "2nd";
export type ShipStatus = "not_ready" | "loading" | "ready" | "shipped" | "marina";

export interface ShipRow {
  job_id: string | null;
  entry_key: string;
  /** "8:00 AM" — the first appointment time parsed from the delivery time; null = none (Marina: always null). */
  time: string | null;
  invoice_number: string | null;
  customer: string | null;
  carrier: string | null;
  /** This day's loads (a split order counts only the loads that ship this day). */
  loads_total: number;
  loads_loaded: number;
  status: ShipStatus;
  bay?: number;
  live: boolean;
  customer_pickup: boolean;
}

// trk-03: delivery_issue = an open driver delivery report (refused / partial / damaged, not acknowledged).
export type AttentionKind = "delivery_issue" | "order_change" | "to_enter" | "qb_review" | "shift_risk" | "shift_notes" | "no_eta" | "bol_email";

export interface AttentionRow {
  kind: AttentionKind;
  /** English fallback text; the UI re-words count rows from `kind` + `count`. */
  label: string;
  detail: string;
  count?: number;
  href: string;
  /** Order changes with open BOL alerts: "Reprint BOL" → /v2/logistics. */
  extra?: { label: string; href: string };
  /** trk-03 delivery_issue rows: the parts the UI words per language ("INV n — refused · load x of y"). */
  issue?: { invoice: string | null; words: string[]; load: number | null; loads: number | null };
}

export type CuttingLine = "Main Line" | "Blue Line" | "Cross Cutter" | "Hole Cutter";
export type CardUnit = "pcs" | "chunks" | "blocks";

export interface LineCard {
  line: CuttingLine;
  state: "on_track" | "at_risk" | "idle";
  current?: {
    job_id: string | null;
    invoice_number: string | null;
    label: string;
    running_min: number;
    done: number | null;
    total: number | null;
    unit: CardUnit;
  };
  /** null = not derivable for this line (see `reason`). */
  jobs_left_this_shift: number | null;
  last?: { label: string; invoice_number: string | null; complete: boolean | null; ago_min: number };
  /** Why some fields are null for this line (the derivation can't produce them without inventing numbers). */
  reason?: string;
  /** hc-01, Hole Cutter only: the latest end-of-shift floor count and ended shifts missing one (from hc_counts). */
  floor_count?: {
    latest: { holed_8: number; holed_10: number; blanks: number; shift: "1st" | "2nd"; count_date: string; created_at: string } | null;
    missing: { date: string; shift: "1st" | "2nd" }[];
  };
}

export interface ManagerHome {
  asOf: string;
  shift: ManagerShift | null;
  kpi: {
    loadsToday: number;
    ordersToday: number;
    loadedOrShipped: number;
    liveToday: number;
    cuttingAtRisk: number;
    attention: number;
  };
  shipments: { today: ShipRow[]; tomorrow: ShipRow[] };
  attention: AttentionRow[];
  cutting: LineCard[];
}

// ------------------------------------------------------------------------------------------------ pure rules

/** ET today and the next calendar day. */
export function etDays(nowMs: number): { today: string; tomorrow: string } {
  const { ymd } = etParts(new Date(nowMs));
  return { today: ymd, tomorrow: addDaysEt(ymd, 1) };
}

/**
 * The shift on the floor now (shiftRisk.SHIFTS wall clock, work days only). 1st 06:00–14:30, 2nd 14:00–22:30: the
 * 14:00–14:30 overlap stays "1st" until the 1st shift ends (its at-risk jobs are the ones due). 3rd shift, nights and
 * weekends → null (the panel shows no shift; nothing is at risk).
 */
/**
 * home-03: the at-risk window. It matches the shift-risk alert's T-2h checkpoint (shiftRisk.T_MINUS_MIN): open from
 * shift end − 120 min until shift end (1st 12:30–14:30, 2nd 20:30–22:30 ET). Before that, nothing on the home page is
 * "at risk", so the KPI isn't red for the whole shift. No shift on the floor → closed.
 */
export function riskWindowOpen(nowMs: number, shift: ManagerShift | null): boolean {
  if (!shift) return false;
  const { minutes } = etParts(new Date(nowMs));
  return minutes >= SHIFTS[shift].end - T_MINUS_MIN && minutes < SHIFTS[shift].end;
}

export function currentShift(nowMs: number): ManagerShift | null {
  const { minutes, weekday } = etParts(new Date(nowMs));
  if (!WORK_DAYS.has(weekday)) return null;
  for (const s of ["1st", "2nd"] as const) {
    if (SHIFTS[s].start <= minutes && minutes < SHIFTS[s].end) return s;
  }
  return null;
}

/** Loading statuses that mean the load is on (or past) the dock. */
const DOCK_ACTIVE = new Set(["loading", "loaded", "in_transit", "delivered"]);
const DEPARTED = new Set(["in_transit", "delivered"]);

/**
 * Carrier View vocabulary (carrier-09): Not ready → Loading (dock activity, not every load loaded) → Ready (every load
 * loaded or beyond) → Shipped (departed). Marina Foam (sister company, never trucked) is its own "When cut" status.
 * `loadStatuses` = loading_assignments.loading_status for each of this row's loads (null = no assignment yet).
 */
export function shipStatus(input: {
  marina: boolean;
  shipmentStatus: string | null;
  loadStatuses: (string | null)[];
}): { status: ShipStatus; loaded: number } {
  const total = input.loadStatuses.length;
  const loaded = input.loadStatuses.filter((s) => isLoaded(s)).length;
  if (input.marina) return { status: "marina", loaded };
  const shipped =
    DEPARTED.has(String(input.shipmentStatus ?? "")) ||
    (total > 0 && input.loadStatuses.every((s) => DEPARTED.has(String(s ?? ""))));
  if (shipped) return { status: "shipped", loaded: Math.max(loaded, total) };
  if (total > 0 && loaded === total) return { status: "ready", loaded };
  if (input.loadStatuses.some((s) => DOCK_ACTIVE.has(String(s ?? "")))) return { status: "loading", loaded };
  return { status: "not_ready", loaded };
}

/** "8:00 AM" + sort minutes from a free-text delivery time; null when it has no time. */
export function shipTime(deliveryTime: string | null | undefined, day: string): { label: string; minutes: number } | null {
  const wc = parseAppointment(deliveryTime ?? null, day);
  return wc ? { label: formatClockMinutes(wc.minutes), minutes: wc.minutes } : null;
}

export const ATTENTION_ORDER: AttentionKind[] = [
  // trk-03: a refused / damaged truck outranks everything else.
  "delivery_issue", "order_change", "to_enter", "qb_review", "shift_risk", "shift_notes", "no_eta", "bol_email",
];
export const ATTENTION_LIST_CAP = 5;

/** Merge per-kind rows in the fixed order; kinds with no rows are omitted. */
export function mergeAttention(parts: Partial<Record<AttentionKind, AttentionRow[]>>): AttentionRow[] {
  return ATTENTION_ORDER.flatMap((k) => parts[k] ?? []);
}

/** First `cap` rows, then one "+N more" row (same kind, `moreHref`). */
export function capRows(rows: AttentionRow[], moreHref: string, cap = ATTENTION_LIST_CAP): AttentionRow[] {
  if (rows.length <= cap) return rows;
  const more = rows.length - cap;
  return [...rows.slice(0, cap), { kind: rows[0].kind, label: `+${more} more`, detail: "", count: more, href: moreHref }];
}

/** A count row, or nothing when the count is 0. */
export function countRow(kind: AttentionKind, count: number, label: string, href: string, detail = ""): AttentionRow[] {
  return count > 0 ? [{ kind, label, detail, count, href }] : [];
}

export interface DeliveryIssueJobRow {
  job_id: string | null;
  invoice_number: string | null;
  load_number: number | null;
  load_count: number | null;
  accepted: string;
  damages: number | boolean;
}

/** trk-03: one row per open delivery report (newest first): "INV n — refused · load x of y" → that order's panel. */
export function deliveryIssueRows(rows: DeliveryIssueJobRow[]): AttentionRow[] {
  return rows.map((r) => {
    const words = issueWords(r);
    const load = r.load_number != null && r.load_count ? ` · load ${r.load_number} of ${r.load_count}` : "";
    return {
      kind: "delivery_issue" as const,
      label: `INV ${r.invoice_number || "—"} — ${words.join(", ")}${load}`,
      detail: "",
      href: r.job_id ? `/v2/logistics?job=${encodeURIComponent(r.job_id)}` : "/v2/logistics",
      issue: { invoice: r.invoice_number, words, load: r.load_number, loads: r.load_count },
    };
  });
}

export interface AlertJobRow {
  job_id: string;
  invoice_number: string | null;
  kind: "lines" | "bol";
  summary: string;
  created_at: string;
  /** open for logistics (ack_logistics_at IS NULL) */
  open_logistics: number | boolean;
}

/** One row per job, newest alert first: "INV {n}: {latest summary}", + Reprint BOL when it has open `bol` alerts. */
export function orderChangeRows(alerts: AlertJobRow[]): AttentionRow[] {
  const byJob = new Map<string, { latest: AlertJobRow; bol: boolean }>();
  for (const a of alerts) {
    const cur = byJob.get(a.job_id);
    const isBol = a.kind === "bol" && !!a.open_logistics;
    if (!cur) byJob.set(a.job_id, { latest: a, bol: isBol });
    else {
      if (a.created_at > cur.latest.created_at) cur.latest = a;
      cur.bol = cur.bol || isBol;
    }
  }
  return Array.from(byJob.values())
    .sort((x, y) => (x.latest.created_at < y.latest.created_at ? 1 : x.latest.created_at > y.latest.created_at ? -1 : 0))
    .map(({ latest, bol }) => ({
      kind: "order_change" as const,
      label: `INV ${latest.invoice_number || "—"}: ${latest.summary}`,
      detail: "",
      href: `/v2/board?job=${encodeURIComponent(latest.job_id)}`,
      ...(bol ? { extra: { label: "Reprint BOL", href: `/v2/logistics?job=${encodeURIComponent(latest.job_id)}&changes=1` } } : {}),
    }));
}

/** Card state: no open session → idle; open session on an at-risk job → at_risk; else on_track. */
export function lineState(open: boolean, jobId: string | null, atRisk: ReadonlySet<string>): LineCard["state"] {
  if (!open) return "idle";
  return jobId && atRisk.has(jobId) ? "at_risk" : "on_track";
}

/** Whole minutes between a stored UTC timestamp and now (never negative); null when unparseable. */
export function minutesSince(ts: string | null | undefined, nowMs: number): number | null {
  const t = parseStoredUtc(ts);
  return t == null ? null : Math.max(0, Math.floor((nowMs - t) / 60_000));
}

// ------------------------------------------------------------------------------------------------ shipments

interface LoadRow { job_id: string; load_number: number | null; loading_status: string | null; bay_number: number | null }

async function loadsByJob(DB: D1Database, ids: string[]): Promise<Map<string, LoadRow[]>> {
  const rows = await allByJobIds<LoadRow>(
    DB,
    ids,
    (ph) => `SELECT la.job_id, la.load_number, la.loading_status, lb.bay_number
               FROM loading_assignments la LEFT JOIN loading_bays lb ON lb.id = la.bay_id
              WHERE la.loading_status <> 'archived' AND la.job_id IN (${ph})`
  );
  const out = new Map<string, LoadRow[]>();
  for (const r of rows) {
    const list = out.get(r.job_id) ?? [];
    list.push(r);
    out.set(r.job_id, list);
  }
  return out;
}

/** Live loads in one row: entryLiveLoads gives null (not live), [] (every load in the row) or the flagged load numbers. */
export function liveLoadsIn(liveScope: number[] | null, loadsTotal: number): number {
  if (liveScope === null) return 0;
  return liveScope.length === 0 ? loadsTotal : liveScope.length;
}

export async function loadShipments(
  DB: D1Database, today: string, tomorrow: string
): Promise<{ today: ShipRow[]; tomorrow: ShipRow[]; liveLoadsToday: number }> {
  // Superset (order date on either day, or any non-archived load with its own ship day on either day), then the exact
  // per-day cut after expansion — the logistics list's split-days rule.
  const where = [
    "shipments.direction = 'outbound'",
    NOT_ARCHIVED_PREDEPARTURE,
    `(substr(shipments.ship_date, 1, 10) IN (?, ?) OR EXISTS (SELECT 1 FROM loading_assignments lw WHERE lw.job_id = shipments.job_id AND lw.loading_status <> 'archived' AND substr(lw.ship_date, 1, 10) IN (?, ?)))`,
  ].join(" AND ");
  const res = await DB.prepare(listSelect(where)).bind(today, tomorrow, today, tomorrow).all();
  const rows = (res.results ?? []) as any[];
  const jobIds = Array.from(new Set(rows.map((r) => r.job_id).filter((v): v is string => !!v)));

  const [days, live, loads, jobsRes] = await Promise.all([
    loadDaysByJob(DB, jobIds),
    fetchLiveLoadByJob(DB, jobIds),
    loadsByJob(DB, jobIds),
    allByJobIds<{ id: string; ship_to_company: string | null }>(DB, jobIds, (ph) => `SELECT id, ship_to_company FROM jobs WHERE id IN (${ph})`),
  ]);
  const shipTo = new Map(jobsRes.map((j) => [j.id, j.ship_to_company]));

  const out: { today: (ShipRow & { _m: number })[]; tomorrow: (ShipRow & { _m: number })[] } = { today: [], tomorrow: [] };
  let liveLoadsToday = 0;
  for (const r of rows) {
    const info = r.job_id ? live.get(r.job_id) : undefined;
    r.live_load = info ? info.live : isLiveLoadCarrier(r.carrier, null); // unlinked: carrier text (logistics route parity)
    r.live_loads = info ? info.live_loads : [];
    for (const e of expandShipmentDays(r, r.job_id ? days.get(r.job_id) ?? [] : [])) {
      const day = String(e.day_date ?? "").slice(0, 10);
      const bucket = day === today ? out.today : day === tomorrow ? out.tomorrow : null;
      if (!bucket) continue;
      const scope: number[] = e.day_loads ?? Array.from({ length: Math.max(Number(e.load_count) || 1, 1) }, (_, i) => i + 1);
      const jobLoads = r.job_id ? loads.get(r.job_id) ?? [] : [];
      const byNum = new Map<number, LoadRow>();
      for (const l of jobLoads) if (l.load_number != null && !byNum.has(Number(l.load_number))) byNum.set(Number(l.load_number), l);
      const scoped: (LoadRow | null)[] = scope.map((n) => byNum.get(n) ?? null);
      const marina = isSisterCompanyDelivery(r.customer ?? null, (r.job_id ? shipTo.get(r.job_id) : null) ?? null);
      const { status, loaded } = shipStatus({ marina, shipmentStatus: r.status, loadStatuses: scoped.map((l) => l?.loading_status ?? null) });
      const t = marina ? null : shipTime(r.delivery_time, day);
      const liveScope = entryLiveLoads(e);
      if (bucket === out.today) liveLoadsToday += liveLoadsIn(liveScope, scope.length);
      const bayLoad = scoped.find((l) => l?.loading_status === "loading" && l.bay_number != null)
        ?? scoped.find((l) => l && !isLoaded(l.loading_status) && l.bay_number != null);
      bucket.push({
        job_id: r.job_id ?? null,
        entry_key: e.entry_key,
        time: t?.label ?? null,
        invoice_number: r.invoice_number ?? null,
        customer: r.customer ?? null,
        carrier: r.carrier || null,
        loads_total: scope.length,
        loads_loaded: loaded,
        status,
        ...(bayLoad?.bay_number != null && status !== "shipped" ? { bay: Number(bayLoad.bay_number) } : {}),
        live: liveScope !== null,
        customer_pickup: !!r.is_customer_pickup,
        _m: marina ? 10_000 : t ? t.minutes : 5_000,
      });
    }
  }
  // Appointment order; rows with no time after timed ones, Marina ("When cut") last. Stable otherwise.
  const strip = (list: (ShipRow & { _m: number })[]) =>
    list.map((x, i) => ({ x, i })).sort((a, b) => a.x._m - b.x._m || a.i - b.i).map(({ x: { _m, ...row } }) => row);
  return { today: strip(out.today), tomorrow: strip(out.tomorrow), liveLoadsToday };
}

// ------------------------------------------------------------------------------------------------ attention

async function deliveryIssues(DB: D1Database): Promise<AttentionRow[]> {
  const { results } = await DB.prepare(
    `SELECT dr.job_id, j.invoice_number, dr.load_number, b.load_count, dr.accepted, dr.damages
       FROM delivery_reports dr
       LEFT JOIN jobs j ON j.id = dr.job_id
       LEFT JOIN bols b ON b.id = dr.bol_id
      WHERE ${openDeliveryIssueSql("dr.")}
      ORDER BY dr.created_at DESC`
  ).all<DeliveryIssueJobRow>();
  return capRows(deliveryIssueRows(results ?? []), "/v2/logistics");
}

async function orderChanges(DB: D1Database): Promise<AttentionRow[]> {
  const { results } = await DB.prepare(
    `SELECT a.job_id, j.invoice_number, a.kind, a.summary, a.created_at,
            (a.ack_logistics_at IS NULL) AS open_logistics
       FROM order_change_alerts a
       JOIN jobs j ON j.id = a.job_id
      WHERE ${ON_SCHEDULE_SQL} AND ((${openFilterSql("production")}) OR (${openFilterSql("logistics")}))
      ORDER BY a.created_at DESC`
  ).all<AlertJobRow>();
  return orderChangeRows(results ?? []);
}

async function toEnterCount(DB: D1Database, today: string): Promise<number> {
  return toEnterQueue(await fetchUnmatchedScheduleRows(DB, today), today).length;
}

async function qbRows(DB: D1Database): Promise<AttentionRow[]> {
  const rows = await listPendingRows(DB, "open");
  return capRows(
    rows.map((r) => ({
      kind: "qb_review" as const,
      label: `INV ${r.doc_number || "—"}`,
      detail: String(r.kind ?? ""),
      // qb-03 (the board's review UI) isn't built: link the order on the board, else the board.
      href: r.job_id ? `/v2/board?job=${encodeURIComponent(r.job_id)}` : "/v2/board",
    })),
    "/v2/board"
  );
}

async function bolEmailPending(DB: D1Database): Promise<{ count: number; shipDate: string }> {
  const shipDate = await nextShippingDateStr(DB);
  const [candidates, sent] = await Promise.all([
    fetchBolEmailCandidates(DB, shipDate),
    // POST /v2/api/bol-email/send logs action 'send' / entity 'bol_email' / id = ship date: once sent, nothing waits.
    DB.prepare(`SELECT 1 AS x FROM activity_log WHERE action = 'send' AND entity_type = 'bol_email' AND entity_id = ? LIMIT 1`)
      .bind(shipDate)
      .first<{ x: number }>(),
  ]);
  return { count: sent ? 0 : candidates.length, shipDate };
}

// ------------------------------------------------------------------------------------------------ cutting

export interface ShiftRisk { shift: ManagerShift | null; atRisk: CandidateJob[]; onShift: CandidateJob[] }

/**
 * At risk = the shift-risk alert's set for the shift on the floor: active jobs whose LAST assigned shift is this shift
 * and whose cutting isn't finished (cuttingFinished). `onShift` = unfinished jobs with ANY chip for this shift
 * (the "jobs left" pool). No shift on the floor → both empty.
 * home-03: loadManagerHome empties `atRisk` outside riskWindowOpen (the alert's last-2-h window); `onShift` is untouched.
 */
export async function loadShiftRisk(DB: D1Database, shift: ManagerShift | null): Promise<ShiftRisk & { counts: Map<string, { n: number; complete: number }> }> {
  if (!shift) return { shift, atRisk: [], onShift: [], counts: new Map() };
  const jobs = await loadCandidateJobs(DB);
  const pool = jobs.filter((j) => j.shifts.includes(shift));
  const counts = await loadLineCounts(DB, pool.map((j) => j.jobId));
  const unfinished = pool.filter((j) => !cuttingFinished(counts.get(j.jobId), j.status));
  const last = new Set(jobsLastOn(unfinished, new Set<ShiftKey>([shift])).map((j) => j.jobId));
  return { shift, atRisk: unfinished.filter((j) => last.has(j.jobId)), onShift: unfinished, counts };
}

interface OpenCutRow {
  job_id: string; line: string; started_at: string; invoice_number: string | null; customer: string | null;
  qty_done: number | null; total: number | null; unit: string | null;
}
interface LastCutRow { job_id: string; line: string; ended_at: string; invoice_number: string | null; line_status: string | null }

async function guillotineCards(DB: D1Database, risk: ShiftRisk, nowMs: number): Promise<LineCard[]> {
  const LINES = ["Main Line", "Blue Line"] as const;
  const [openRes, lastRes, lineStatusRows] = await Promise.all([
    DB.prepare(
      `SELECT cs.job_id, cs.line, cs.started_at, j.invoice_number, j.customer, cl.qty_done,
              COALESCE(cpl.qty_target, cl.qty_target) AS total, cpl.unit
         FROM cutting_sessions cs
         JOIN jobs j ON j.id = cs.job_id
         LEFT JOIN cutting_lines cl ON cl.job_id = cs.job_id AND cl.line = cs.line
         LEFT JOIN cut_plan_lines cpl ON cpl.job_id = cs.job_id AND cpl.line = cs.line
        WHERE cs.status = 'open' AND cs.line IN ('Main Line', 'Blue Line')
        ORDER BY cs.started_at DESC`
    ).all<OpenCutRow>(),
    DB.prepare(
      `SELECT x.job_id, x.line, x.ended_at, j.invoice_number, cl.line_status
         FROM (SELECT job_id, line, ended_at,
                      ROW_NUMBER() OVER (PARTITION BY line ORDER BY ended_at DESC) AS rn
                 FROM cutting_sessions
                WHERE status = 'closed' AND ended_at IS NOT NULL AND line IN ('Main Line', 'Blue Line')) x
         JOIN jobs j ON j.id = x.job_id
         LEFT JOIN cutting_lines cl ON cl.job_id = x.job_id AND cl.line = x.line
        WHERE x.rn = 1`
    ).all<LastCutRow>(),
    allByJobIds<{ job_id: string; line: string; line_status: string }>(
      DB,
      risk.onShift.map((j) => j.jobId),
      (ph) => `SELECT job_id, line, line_status FROM cutting_lines WHERE line IN ('Main Line', 'Blue Line') AND job_id IN (${ph})`
    ),
  ]);
  const atRisk = new Set(risk.atRisk.map((j) => j.jobId));
  return LINES.map((line): LineCard => {
    // Several open sessions on one line (two operators) → the most recently started one is "current".
    const open = (openRes.results ?? []).find((r) => r.line === line);
    const left = risk.shift
      ? new Set(lineStatusRows.filter((r) => r.line === line && r.line_status !== "complete").map((r) => r.job_id)).size
      : null;
    const card: LineCard = { line, state: lineState(!!open, open?.job_id ?? null, atRisk), jobs_left_this_shift: left };
    if (open) {
      card.current = {
        job_id: open.job_id,
        invoice_number: open.invoice_number,
        label: open.customer || "—",
        running_min: minutesSince(open.started_at, nowMs) ?? 0,
        done: open.qty_done ?? 0,
        total: open.total != null && Number(open.total) > 0 ? Number(open.total) : null,
        unit: open.unit === "chunk" ? "chunks" : "pcs",
      };
    } else {
      const last = (lastRes.results ?? []).find((r) => r.line === line);
      const ago = last ? minutesSince(last.ended_at, nowMs) : null;
      if (last && ago != null) {
        card.last = { label: `INV ${last.invoice_number || "—"}`, invoice_number: last.invoice_number, complete: last.line_status === "complete", ago_min: ago };
      }
    }
    if (!risk.shift) card.reason = "No shift on the floor now: jobs left is per shift.";
    return card;
  });
}

async function chunkCards(DB: D1Database, nowMs: number): Promise<LineCard[]> {
  const [openRes, lastRes, ccLeft, counts] = await Promise.all([
    DB.prepare(
      `SELECT cs.board, cs.ref_id, cs.started_at, a.label AS cc_label, a.qty_done AS cc_done, a.target_chunks AS cc_target,
              s.label AS hc_label
         FROM chunk_sessions cs
         LEFT JOIN cc_assignments a ON cs.board = 'cc' AND a.id = cs.ref_id
         LEFT JOIN hc_slots s ON cs.board = 'hc' AND s.slot_key = cs.ref_id
        WHERE cs.status = 'open' AND cs.board IN ('cc', 'hc')
        ORDER BY cs.started_at DESC`
    ).all<{ board: string; ref_id: string; started_at: string; cc_label: string | null; cc_done: number | null; cc_target: number | null; hc_label: string | null }>(),
    DB.prepare(
      `SELECT x.board, x.ended_at, a.label AS cc_label, a.status AS cc_status, s.label AS hc_label
         FROM (SELECT board, ref_id, ended_at,
                      ROW_NUMBER() OVER (PARTITION BY board ORDER BY ended_at DESC) AS rn
                 FROM chunk_sessions
                WHERE status = 'closed' AND ended_at IS NOT NULL AND board IN ('cc', 'hc')) x
         LEFT JOIN cc_assignments a ON x.board = 'cc' AND a.id = x.ref_id
         LEFT JOIN hc_slots s ON x.board = 'hc' AND s.slot_key = x.ref_id
        WHERE x.rn = 1`
    ).all<{ board: string; ended_at: string; cc_label: string | null; cc_status: string | null; hc_label: string | null }>(),
    DB.prepare(`SELECT COUNT(*) AS n FROM cc_assignments WHERE status != 'complete'`).first<{ n: number }>(),
    loadHcCounts(DB, nowMs),
  ]);
  const open = (b: string) => (openRes.results ?? []).find((r) => r.board === b);
  const last = (b: string) => (lastRes.results ?? []).find((r) => r.board === b);

  const cc: LineCard = {
    line: "Cross Cutter",
    state: open("cc") ? "on_track" : "idle",
    jobs_left_this_shift: Number(ccLeft?.n ?? 0),
    reason: "Cross Cutter assignments aren't tied to jobs or shifts: no invoice, never at risk; jobs left = its whole open queue.",
  };
  const o = open("cc");
  if (o) {
    cc.current = {
      job_id: null, invoice_number: null, label: o.cc_label || "—", running_min: minutesSince(o.started_at, nowMs) ?? 0,
      done: o.cc_done ?? 0, total: o.cc_target != null && Number(o.cc_target) > 0 ? Number(o.cc_target) : null, unit: "chunks",
    };
  } else {
    const l = last("cc");
    const ago = l ? minutesSince(l.ended_at, nowMs) : null;
    if (l && ago != null) cc.last = { label: l.cc_label || "—", invoice_number: null, complete: l.cc_status === "complete", ago_min: ago };
  }

  const hc: LineCard = {
    line: "Hole Cutter",
    state: open("hc") ? "on_track" : "idle",
    jobs_left_this_shift: null,
    reason: "Hole Cutter slots have no job, target or queue: no invoice, no progress bar, no jobs left; never at risk.",
  };
  const h = open("hc");
  if (h) {
    hc.current = {
      job_id: null, invoice_number: null, label: h.hc_label || h.ref_id, running_min: minutesSince(h.started_at, nowMs) ?? 0,
      done: null, total: null, unit: "blocks",
    };
  } else {
    const l = last("hc");
    const ago = l ? minutesSince(l.ended_at, nowMs) : null;
    if (l && ago != null) hc.last = { label: l.hc_label || "—", invoice_number: null, complete: null, ago_min: ago };
  }
  const lc = counts.latest;
  hc.floor_count = {
    latest: lc
      ? { holed_8: lc.holed_8, holed_10: lc.holed_10, blanks: lc.blanks, shift: lc.shift, count_date: lc.count_date, created_at: lc.created_at }
      : null,
    missing: counts.missing,
  };
  return [cc, hc];
}

// ------------------------------------------------------------------------------------------------ the whole payload

export async function loadManagerHome(DB: D1Database, nowMs: number): Promise<ManagerHome> {
  const { today, tomorrow } = etDays(nowMs);
  const shift = currentShift(nowMs);

  const [ships, changes, toEnter, qb, risk, notes, bolEmail, chunk, deliveryIssueList] = await Promise.all([
    loadShipments(DB, today, tomorrow),
    orderChanges(DB),
    toEnterCount(DB, today),
    qbRows(DB),
    loadShiftRisk(DB, shift),
    loadUnviewedNotes(DB),
    bolEmailPending(DB),
    chunkCards(DB, nowMs),
    deliveryIssues(DB),
  ]);
  // home-03: at risk only inside the last 2 h of the shift (the alert's window); onShift / jobs-left unchanged.
  const riskNow: typeof risk = riskWindowOpen(nowMs, shift) ? risk : { ...risk, atRisk: [] };
  const guillotine = await guillotineCards(DB, riskNow, nowMs);

  const noEtaLoads = [...ships.today, ...ships.tomorrow]
    .filter((r) => !r.time && r.status !== "marina" && r.status !== "shipped" && !r.customer_pickup)
    .reduce((n, r) => n + r.loads_total, 0);

  const attention = mergeAttention({
    delivery_issue: deliveryIssueList,
    order_change: changes,
    to_enter: countRow("to_enter", toEnter, `${toEnter} to enter`, "/v2/orders"),
    qb_review: qb,
    shift_risk: capRows(
      riskNow.atRisk.map((j) => ({ kind: "shift_risk" as const, label: `INV ${j.invoiceNumber || "—"}`, detail: j.customer || "", href: "/v2/cutting" })),
      "/v2/cutting"
    ),
    shift_notes: countRow("shift_notes", notes.count, `${notes.count} unviewed shift notes`, "/v2/notes", notes.latestSubject ?? ""),
    no_eta: countRow("no_eta", noEtaLoads, `${noEtaLoads} loads without a delivery time`, "/v2/logistics"),
    bol_email: countRow("bol_email", bolEmail.count, `${bolEmail.count} BOLs waiting to send`, "/v2/logistics/bol-email", bolEmail.shipDate),
  });

  return {
    asOf: new Date(nowMs).toISOString(),
    shift,
    kpi: {
      loadsToday: ships.today.reduce((n, r) => n + r.loads_total, 0),
      ordersToday: new Set(ships.today.map((r) => r.job_id ?? r.entry_key)).size,
      loadedOrShipped: ships.today.reduce((n, r) => n + Math.min(r.loads_loaded, r.loads_total), 0),
      liveToday: ships.liveLoadsToday,
      cuttingAtRisk: riskNow.atRisk.length,
      attention: attention.length,
    },
    shipments: { today: ships.today, tomorrow: ships.tomorrow },
    attention,
    cutting: [...guillotine, ...chunk],
  };
}
