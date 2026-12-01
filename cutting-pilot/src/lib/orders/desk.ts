// src/lib/orders/desk.ts — ord-dash-01
// Pure builder for GET /v2/api/orders/desk (Orders intake desk): KPIs, recent intake list and the
// needs-attention rules. No DB, no clock — `todayEt` is passed in. The route only fetches rows.
// jobs.created_at comes in two UTC shapes ("2026-10-01T01:38:53.048Z" older, "2026-11-20 13:41:51"
// current); always bucket with etDateKey, never compare created_at strings to ET dates.
// Exercised by desk.selfcheck.ts (`npx tsx src/lib/orders/desk.selfcheck.ts` from cutting-pilot/).
// ord-dash-05: `schedule_changed` (unacked job_load_times changes, one item per in-scope job) and
// basis "ship" (recent windowed on ship_date instead of the created_at ET date).
// ord-dash-06: unmatched schedule rows become the `to_enter` queue (grouped by invoice) instead of
// `schedule_gap` attention items.
import { etDateKey, parseStoredUtc } from "../etDateTime";
import { linesMissingDims } from "../orderLineDims";
import { parseProcesses } from "../processes";
import { isSisterCompanyDelivery } from "../logistics/toLoadSheet";
import type { AttentionItem, AttentionRule, DeskBasis, DeskKpis, DeskRecentRow, ToEnterItem } from "../../types/ordersDesk";

export const DESK_MAX_RANGE_DAYS = 92;
export const ATTENTION_STATUSES = ["not_started", "in_production", "done"] as const;

// ── Date helpers (YYYY-MM-DD, UTC-noon based so DST never shifts a day) ─────────────────────────
export function isYmd(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function addDaysEt(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}

/** Current ET week Monday → Sunday for an ET date. A Sunday belongs to the week starting six days earlier. */
export function etWeekRange(todayEt: string): { from: string; to: string } {
  const [y, m, d] = todayEt.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() + 6) % 7; // 0 = Mon … 6 = Sun
  const from = addDaysEt(todayEt, -dow);
  return { from, to: addDaysEt(from, 6) };
}

export function validDeskRange(from: string, to: string): { ok: true } | { ok: false; error: string } {
  if (!isYmd(from) || !isYmd(to)) return { ok: false, error: "from and to must be dates (YYYY-MM-DD)." };
  if (from > to) return { ok: false, error: "The start date is after the end date." };
  const [a, b] = [from, to].map((s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); });
  if (Math.round((b - a) / 86400000) + 1 > DESK_MAX_RANGE_DAYS) {
    return { ok: false, error: `Pick a range of ${DESK_MAX_RANGE_DAYS} days or fewer.` };
  }
  return { ok: true };
}

// ── Input rows ──────────────────────────────────────────────────────────────────────────────────
export interface DeskJobRow {
  id: string;
  invoice_number: string | null;
  customer: string | null;
  ship_date: string | null;
  status: string;
  source: string | null;
  total_bdft: number | null;
  load_count: number | null;
  line_count?: number | null;
  created_at: string;
  archived_at: string | null;
}
export interface DeskScopeJobRow {
  id: string;
  invoice_number: string | null;
  customer: string | null;
  ship_date: string | null;
  status: string;
  archived_at: string | null;
  method: string | null;
  ship_to_company: string | null;
  ship_to_verified: string | null;
  processes: unknown;
}
export interface DeskLineRow {
  job_id: string;
  part_number: string | null;
  description: string | null;
  dimensions: string | null;
  sort_order: number | null;
}
export interface DeskScheduleRow {
  invoice_number: string | null;
  ship_date: string | null;
  customer: string | null;
  sheet_status: string | null;
  match_job_id: string | null;
  has_job?: number | boolean | null;   // route's LEFT JOIN result; rows with a job are dropped
  // ord-dash-06 (queue columns; the sheet is text, so numerics are coerced in toEnterQueue)
  load_count?: number | string | null;
  carrier?: string | null;
  delivery_time?: string | null;
  total_bdft?: number | string | null;
  location?: string | null;
  created_at?: string | null;
  sort_order?: number | string | null;
}
/** ord-dash-05: one job_load_times row with a sheet-driven change (route: changed_at set, not acked). */
export interface DeskLoadChangeRow {
  job_id: string;
  load_number: number | null;
  prev_display: string | null;
  display: string | null;
  changed_at: string | null;
  change_acked_at?: string | null;   // the route never selects acked rows; re-checked here anyway
}
export interface DeskInput {
  from: string;
  to: string;
  basis?: DeskBasis;            // ord-dash-05; default "entered" (created_at ET date)
  recentJobs: DeskJobRow[];     // superset; exact ET cut happens here (ship basis: exact ship_date cut)
  weekJobs: DeskJobRow[];       // superset for the current ET week
  scopeJobs: DeskScopeJobRow[]; // candidates for the attention rules (filtered again here)
  lines: DeskLineRow[];
  schedule: DeskScheduleRow[];  // unmatched schedule rows with no job (route-filtered)
  loadChanges?: DeskLoadChangeRow[]; // ord-dash-05: unacked load-time changes for the scope jobs
}

const blank = (v: unknown) => String(v ?? "").trim() === "";

/** archived_at null AND status ∈ {not_started, in_production, done} AND (no ship date OR ship_date ≥ today ET). */
export function inAttentionScope(
  job: { archived_at: string | null; status: string | null; ship_date: string | null },
  todayEt: string
): boolean {
  if (job.archived_at) return false;
  if (!(ATTENTION_STATUSES as readonly string[]).includes(String(job.status ?? ""))) return false;
  const sd = String(job.ship_date ?? "").trim();
  return sd === "" || sd >= todayEt;
}

export function dimsDetail(lines: number[]): string | null {
  if (!lines.length) return null;
  return lines.length === 1 ? `Line ${lines[0]}` : `Lines ${lines.join(", ")}`;
}

const ADDRESS_FLAGGED = new Set(["unverified", "unverifiable"]);

/** Job-level rules for one in-scope job (scope is NOT checked here). */
export function jobAttention(job: DeskScopeJobRow, jobLines: DeskLineRow[]): AttentionItem[] {
  const base = { job_id: job.id, invoice_number: job.invoice_number, customer: job.customer, ship_date: blank(job.ship_date) ? null : String(job.ship_date).trim() };
  const out: AttentionItem[] = [];
  if (blank(job.ship_date)) out.push({ rule: "no_ship_date", ...base, detail: null });
  if (parseProcesses(job.processes).length === 0) out.push({ rule: "no_processes", ...base, detail: null });
  const ordered = [...jobLines].sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  const missing = linesMissingDims(ordered);
  if (missing.length) out.push({ rule: "blank_dims", ...base, detail: dimsDetail(missing) });
  const verified = blank(job.ship_to_verified) ? "unverified" : String(job.ship_to_verified).trim();
  const pickup = String(job.method ?? "").trim().toLowerCase() === "customer pickup";
  if (ADDRESS_FLAGGED.has(verified) && !pickup && !isSisterCompanyDelivery(job.customer, job.ship_to_company)) {
    out.push({ rule: "address_unverified", ...base, detail: verified });
  }
  return out;
}

export const CHANGE_DETAIL_CAP = 3;

/**
 * ord-dash-05 detail for one job's open load-time changes (rows already filtered to open ones).
 * One changed row on load 1 (or no load number): "Thurs 8:30AM → Tues 8:30AM". Otherwise each row is
 * prefixed "Load N: ", by load number, joined "; ", capped at 3 then "+N more". A null prev → "—".
 */
export function changeDetail(rows: DeskLoadChangeRow[]): string | null {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => (Number(a.load_number) || 0) - (Number(b.load_number) || 0));
  const arrow = (r: DeskLoadChangeRow) => `${r.prev_display ?? "—"} → ${r.display ?? "—"}`;
  if (sorted.length === 1 && (Number(sorted[0].load_number) || 1) <= 1) return arrow(sorted[0]);
  const shown = sorted.slice(0, CHANGE_DETAIL_CAP).map((r) => `Load ${Number(r.load_number) || 1}: ${arrow(r)}`);
  const more = sorted.length - CHANGE_DETAIL_CAP;
  return more > 0 ? `${shown.join("; ")}; +${more} more` : shown.join("; ");
}

/** Open = changed_at set and not acknowledged. */
export function openLoadChanges(rows: DeskLoadChangeRow[]): DeskLoadChangeRow[] {
  return rows.filter((r) => !blank(r.changed_at) && blank(r.change_acked_at));
}

/** Sheet numeric → number: "2" → 2, "1,200" → 1200, "" / null / junk → null. */
export function sheetNum(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/,/g, "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const textOrNull = (v: unknown) => (blank(v) ? null : String(v).trim());

/**
 * ord-dash-06 "To enter" queue. Same inclusion rule as ord-dash-01's schedule gaps: match_job_id null,
 * no job (archived or not) with the trimmed invoice, non-blank invoice, ship_date ≥ yesterday ET,
 * Marina counted. Then grouped by trimmed invoice: earliest ship date, distinct days ascending, loads
 * and bdft summed (null when every row is blank), text fields from the first row (ship date, then
 * sheet sort_order) that has one, first_seen_at = earliest created_at. Sorted ship_date asc, then the
 * first row's sort_order, then invoice.
 */
export function toEnterQueue(rows: DeskScheduleRow[], todayEt: string, jobInvoices: ReadonlySet<string> = new Set()): ToEnterItem[] {
  const yesterday = addDaysEt(todayEt, -1);
  const byInv = new Map<string, DeskScheduleRow[]>();
  for (const r of rows) {
    if (r.match_job_id) continue;
    if (r.has_job) continue;
    const inv = String(r.invoice_number ?? "").trim();
    const sd = String(r.ship_date ?? "").trim();
    if (!inv || !sd || sd < yesterday) continue;
    if (jobInvoices.has(inv)) continue;
    const list = byInv.get(inv) ?? [];
    list.push(r);
    byInv.set(inv, list);
  }
  const order = (r: DeskScheduleRow) => sheetNum(r.sort_order) ?? 0;
  const items: { item: ToEnterItem; sort: number }[] = [];
  byInv.forEach((list, inv) => {
    const sorted = [...list].sort((a, b) => {
      const sa = String(a.ship_date).trim();
      const sb = String(b.ship_date).trim();
      return sa !== sb ? (sa < sb ? -1 : 1) : order(a) - order(b);
    });
    const firstText = (k: "customer" | "carrier" | "delivery_time" | "location" | "sheet_status") => {
      for (const r of sorted) {
        const t = textOrNull(r[k]);
        if (t) return t;
      }
      return null;
    };
    const sum = (k: "load_count" | "total_bdft") => {
      let total: number | null = null;
      for (const r of sorted) {
        const n = sheetNum(r[k]);
        if (n != null) total = (total ?? 0) + n;
      }
      return total;
    };
    let firstSeen = "";
    for (const r of sorted) {
      const c = String(r.created_at ?? "").trim();
      if (c && (!firstSeen || (parseStoredUtc(c) ?? Infinity) < (parseStoredUtc(firstSeen) ?? Infinity))) firstSeen = c;
    }
    const days = Array.from(new Set(sorted.map((r) => String(r.ship_date).trim())));
    items.push({
      sort: order(sorted[0]),
      item: {
        invoice_number: inv,
        customer: firstText("customer"),
        ship_date: days[0],
        load_count: sum("load_count"),
        carrier: firstText("carrier"),
        delivery_time: firstText("delivery_time"),
        total_bdft: sum("total_bdft"),
        location: firstText("location"),
        sheet_status: firstText("sheet_status"),
        first_seen_at: firstSeen,
        days,
      },
    });
  });
  items.sort((a, b) => {
    if (a.item.ship_date !== b.item.ship_date) return a.item.ship_date < b.item.ship_date ? -1 : 1;
    if (a.sort !== b.sort) return a.sort - b.sort;
    return a.item.invoice_number < b.item.invoice_number ? -1 : a.item.invoice_number > b.item.invoice_number ? 1 : 0;
  });
  return items.map((x) => x.item);
}

const ruleGroup = (r: AttentionRule) => (r === "schedule_gap" ? 0 : r === "schedule_changed" ? 1 : 2);

function cmpItems(a: AttentionItem, b: AttentionItem, changedAt?: ReadonlyMap<string, string>): number {
  const ga = ruleGroup(a.rule);
  const gb = ruleGroup(b.rule);
  if (ga !== gb) return ga - gb;
  if (ga === 1 && changedAt) {
    // schedule_changed: newest change first.
    const ca = parseStoredUtc(changedAt.get(a.job_id ?? "") ?? null) ?? 0;
    const cb = parseStoredUtc(changedAt.get(b.job_id ?? "") ?? null) ?? 0;
    if (ca !== cb) return cb - ca;
  }
  const sa = a.ship_date ?? "";
  const sb = b.ship_date ?? "";
  if (sa !== sb) {
    if (!sa) return -1; // nulls first
    if (!sb) return 1;
    return sa < sb ? -1 : 1;
  }
  const ia = a.invoice_number ?? "";
  const ib = b.invoice_number ?? "";
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/** Gaps, then schedule_changed (newest `changedAt[job_id]` first), then the job rules; then ship asc
 *  (nulls first) and invoice. */
export function orderAttention(items: AttentionItem[], changedAt?: ReadonlyMap<string, string>): AttentionItem[] {
  return [...items].sort((a, b) => cmpItems(a, b, changedAt));
}

export function buildDesk(input: DeskInput, todayEt: string): {
  kpis: DeskKpis;
  recent: DeskRecentRow[];
  attention: AttentionItem[];
  to_enter: ToEnterItem[];
} {
  // Attention
  const linesBy = new Map<string, DeskLineRow[]>();
  for (const l of input.lines ?? []) {
    const list = linesBy.get(l.job_id) ?? [];
    list.push(l);
    linesBy.set(l.job_id, list);
  }
  const changesBy = new Map<string, DeskLoadChangeRow[]>();
  for (const c of openLoadChanges(input.loadChanges ?? [])) {
    const list = changesBy.get(c.job_id) ?? [];
    list.push(c);
    changesBy.set(c.job_id, list);
  }
  const jobItems: AttentionItem[] = [];
  const rulesBy = new Map<string, AttentionRule[]>();
  const changedAt = new Map<string, string>();
  for (const j of input.scopeJobs ?? []) {
    if (!inAttentionScope(j, todayEt)) continue;
    const items: AttentionItem[] = [];
    const changes = changesBy.get(j.id);
    if (changes?.length) {
      items.push({
        rule: "schedule_changed", job_id: j.id, invoice_number: j.invoice_number, customer: j.customer,
        ship_date: blank(j.ship_date) ? null : String(j.ship_date).trim(), detail: changeDetail(changes),
      });
      let newest = "";
      for (const c of changes) {
        if ((parseStoredUtc(c.changed_at) ?? 0) >= (parseStoredUtc(newest) ?? 0)) newest = String(c.changed_at);
      }
      changedAt.set(j.id, newest);
    }
    items.push(...jobAttention(j, linesBy.get(j.id) ?? []));
    if (items.length) rulesBy.set(j.id, items.map((i) => i.rule));
    jobItems.push(...items);
  }
  // ord-dash-06: unmatched schedule rows go to the to_enter queue, never into attention[].
  const toEnter = toEnterQueue(input.schedule ?? [], todayEt);
  const attention = orderAttention(jobItems, changedAt);

  // Recent: entered → exact ET cut on created_at; ship (ord-dash-05) → exact ship_date cut (plain
  // YYYY-MM-DD string compare), every status, archived included.
  const byShip = input.basis === "ship";
  const recent: DeskRecentRow[] = [];
  const seenRecent = new Set<string>();
  for (const j of input.recentJobs ?? []) {
    const et = etDateKey(j.created_at);
    if (byShip) {
      const sd = String(j.ship_date ?? "").trim();
      if (!isYmd(sd) || sd < input.from || sd > input.to || seenRecent.has(j.id)) continue;
      seenRecent.add(j.id);
    } else if (!et || et < input.from || et > input.to) continue;
    recent.push({
      id: j.id,
      invoice_number: j.invoice_number,
      customer: j.customer,
      ship_date: j.ship_date,
      status: j.status,
      source: j.source,
      total_bdft: j.total_bdft == null ? null : Number(j.total_bdft),
      load_count: j.load_count == null ? null : Number(j.load_count),
      line_count: Number(j.line_count) || 0,
      created_at: j.created_at,
      created_et_date: et ?? "",
      archived: !!j.archived_at,
      attention: rulesBy.get(j.id) ?? [],
    });
  }
  if (byShip) {
    const sd = (r: DeskRecentRow) => String(r.ship_date ?? "").trim();
    recent.sort((a, b) => {
      if (sd(a) !== sd(b)) return sd(a) < sd(b) ? -1 : 1;
      const ia = a.invoice_number ?? "";
      const ib = b.invoice_number ?? "";
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    });
  } else {
    recent.sort((a, b) => (parseStoredUtc(b.created_at) ?? 0) - (parseStoredUtc(a.created_at) ?? 0));
  }

  // KPIs (week is the current ET week, independent of from/to)
  const week = etWeekRange(todayEt);
  let enteredToday = 0;
  let enteredWeek = 0;
  let bdftWeek = 0;
  const seen = new Set<string>();
  for (const j of input.weekJobs ?? []) {
    if (seen.has(j.id)) continue;
    seen.add(j.id);
    const et = etDateKey(j.created_at);
    if (!et) continue;
    if (et === todayEt) enteredToday += 1;
    if (et >= week.from && et <= week.to) {
      enteredWeek += 1;
      bdftWeek += Number(j.total_bdft) || 0;
    }
  }

  return {
    kpis: {
      entered_today: enteredToday,
      entered_week: enteredWeek,
      bdft_week: Math.round(bdftWeek),
      attention_jobs: rulesBy.size,
      schedule_gaps: toEnter.length,
    },
    recent,
    attention,
    to_enter: toEnter,
  };
}
