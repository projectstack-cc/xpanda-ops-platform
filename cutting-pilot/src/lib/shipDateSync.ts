// src/lib/shipDateSync.ts
// ship-days-02: schedule sheet → order ship date (jobs + outbound shipment) and unshipped BOL dates.
// Reads only `schedule_rows` (already in D1 from the 10-min ingest) — no Google calls. Per-load days
// already follow the schedule via the ship-days-01 triggers (job_load_times → loading_assignments).
// Locked decisions (Steve, 2026-11-30):
//   1. The schedule wins for the order ship date; an in-app edit that disagrees is reverted next poll.
//   2. Unshipped BOLs are re-dated to their load's ship day and the alert says to reprint.
//   3. A blank jobs.ship_date is a hold: never filled, and that job's shipment and BOLs are skipped.
//   4. Only rows from the weeks fetched by this poll count (stale past-week rows never pull a date back).
//   5. The order's day = the earliest schedule day among its rows in the fetched weeks.
//   6. Partially or fully shipped orders are frozen (any in_transit/delivered load, or status 'shipped').
// Runs from runSchedulePoll only (cron context: no session, system actor). Each job is isolated in
// its own try/catch.
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { dispatchNotification, type PushEnv } from "@/lib/push";
import { logActivity } from "@/lib/activityLog";
import { DAY_ABBR } from "@/lib/loadTimes";
import { isOnSchedule, loadTag, recordAlerts } from "@/lib/changeAlerts";

export interface ShipDateSyncEnv extends PushEnv {
  DB: D1Database;
}

const CHUNK = 90; // D1 100-bound-param ceiling
const SHIPPED_LOAD_STATUSES = ["in_transit", "delivered"];
const SKIP_BOL_LOAD_STATUSES = ["in_transit", "delivered", "archived"];
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);

// ── Pure helpers (asserted by shipDateSync.selfcheck.ts) ────────────────────────────────────

export function isIsoDay(s: string | null | undefined): boolean {
  return ISO_DAY_RE.test(String(s ?? "").trim().slice(0, 10));
}

/** "Tues 12/1"; "—" for blank/invalid. UTC weekday math, as in loadTimes.ts. */
export function dayLabel(iso: string | null | undefined): string {
  const day = String(iso ?? "").trim().slice(0, 10);
  if (!ISO_DAY_RE.test(day)) return "—";
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return "—";
  return `${DAY_ABBR[dt.getUTCDay()]} ${m}/${d}`;
}

/** The earliest valid YYYY-MM-DD among the rows (first 10 chars), else null. */
export function scheduleDayForJob(rows: { ship_date: string | null }[]): string | null {
  let best: string | null = null;
  for (const r of rows) {
    const day = String(r.ship_date ?? "").trim().slice(0, 10);
    if (!ISO_DAY_RE.test(day)) continue;
    if (best === null || day < best) best = day;
  }
  return best;
}

export type OrderShipDateDecision =
  | { kind: "none" }
  | { kind: "hold" }
  | { kind: "frozen" }
  | { kind: "same" }
  | { kind: "change"; from: string; to: string };

/** Checked in order: none → hold → frozen → same → change (hold wins over frozen). */
export function decideOrderShipDate(input: {
  current: string | null;
  scheduleDay: string | null;
  jobStatus: string;
  anyLoadShipped: boolean;
}): OrderShipDateDecision {
  const { scheduleDay } = input;
  if (!scheduleDay || !isIsoDay(scheduleDay)) return { kind: "none" };
  const current = String(input.current ?? "").trim();
  if (!current) return { kind: "hold" };
  if (input.jobStatus === "shipped" || input.anyLoadShipped) return { kind: "frozen" };
  const from = current.slice(0, 10);
  const to = scheduleDay.slice(0, 10);
  if (from === to) return { kind: "same" };
  return { kind: "change", from, to };
}

/**
 * Same contract as loadTimesSync.stripDeliveryTimeOverride, for any key. null/"" → untouched.
 * Malformed JSON or a non-object → untouched, `malformed` set (caller logs). Key absent → unchanged.
 */
export function stripRenderOverrideKey(
  raw: string | null | undefined,
  key: string
): { value: string | null; changed: boolean; malformed: boolean } {
  if (raw == null || raw === "") return { value: raw ?? null, changed: false, malformed: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { value: raw, changed: false, malformed: true };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { value: raw, changed: false, malformed: true };
  if (!Object.prototype.hasOwnProperty.call(parsed, key)) return { value: raw, changed: false, malformed: false };
  const copy = { ...(parsed as Record<string, unknown>) };
  delete copy[key];
  return { value: JSON.stringify(copy), changed: true, malformed: false };
}

export interface BolRedateInputBol {
  id: string;
  bol_number: string | null;
  load_number: number | null;
  date: string | null;
  is_master_bol: number | null;
  created_at: string;
}

export interface BolRedateInputLoad {
  load_number: number | null;
  ship_date: string | null;
  loading_status: string | null;
}

export interface BolRedate {
  id: string;
  bol_number: string | null;
  load_number: number | null;
  from: string;
  to: string;
}

/**
 * Which BOLs to re-date for one job. Newest BOL per load (created_at DESC); a single null-load_number
 * BOL on a one-load job counts as load 1, other null-load BOLs are ignored (same rule as
 * loadTimesSync.syncOneJob). Master BOLs and in_transit/delivered/archived loads are skipped.
 * Target = the load's own non-blank ship_date, else orderDay.
 */
export function pickBolRedates(input: {
  orderDay: string;
  oneLoadJob: boolean;
  bols: BolRedateInputBol[];
  loads: BolRedateInputLoad[];
}): BolRedate[] {
  const sorted = [...input.bols].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  const nullLoad = sorted.filter((b) => b.load_number == null);
  const newestByLoad = new Map<number, BolRedateInputBol>();
  for (const b of sorted) {
    if (b.load_number == null) continue;
    const n = Number(b.load_number);
    if (!newestByLoad.has(n)) newestByLoad.set(n, b);
  }
  if (input.oneLoadJob && nullLoad.length === 1 && sorted.length === 1) newestByLoad.set(1, nullLoad[0]);

  const out: BolRedate[] = [];
  for (const [n, bol] of Array.from(newestByLoad.entries()).sort((a, b) => a[0] - b[0])) {
    if (Number(bol.is_master_bol) === 1) continue;
    const load = input.loads.find((l) => l.load_number != null && Number(l.load_number) === n);
    if (load && SKIP_BOL_LOAD_STATUSES.includes(String(load.loading_status))) continue;
    const loadDay = String(load?.ship_date ?? "").trim().slice(0, 10);
    const target = loadDay ? loadDay : input.orderDay;
    const from = String(bol.date ?? "").slice(0, 10);
    if (from !== target) out.push({ id: bol.id, bol_number: bol.bol_number, load_number: bol.load_number ?? n, from, to: target });
  }
  return out;
}

// ── D1 helpers ──────────────────────────────────────────────────────────────────────────────

async function allChunked<T>(db: D1Database, ids: string[], sqlFor: (ph: string) => string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const { results } = await db.prepare(sqlFor(chunk.map(() => "?").join(","))).bind(...chunk).all<T>();
    out.push(...(results ?? []));
  }
  return out;
}

interface CandidateJob {
  id: string;
  invoice_number: string;
  ship_date: string | null;
  status: string;
  load_count: number | null;
}

interface BolRec extends BolRedateInputBol {
  render_overrides: string | null;
}

// ── Sync ────────────────────────────────────────────────────────────────────────────────────

export async function syncShipDatesFromSchedule(env: ShipDateSyncEnv, fetchedWeeks: string[]): Promise<void> {
  const db = env.DB;
  const weeks = Array.from(new Set(fetchedWeeks.filter(Boolean)));
  if (!weeks.length) return;

  // 1. Window rows (fetched weeks only — stale past-week rows never count).
  const rows = await allChunked<{ match_job_id: string; ship_date: string | null }>(db, weeks, (ph) =>
    `SELECT match_job_id, ship_date FROM schedule_rows WHERE ship_week IN (${ph}) AND match_job_id IS NOT NULL`
  );
  const rowsByJob = new Map<string, { ship_date: string | null }[]>();
  for (const r of rows) {
    const list = rowsByJob.get(r.match_job_id) ?? [];
    list.push(r);
    rowsByJob.set(r.match_job_id, list);
  }
  const jobIds = Array.from(rowsByJob.keys());
  if (!jobIds.length) return;

  // 2. Candidate jobs.
  const jobs = await allChunked<CandidateJob>(db, jobIds, (ph) =>
    `SELECT id, invoice_number, ship_date, status, load_count FROM jobs WHERE id IN (${ph}) AND archived_at IS NULL`
  );

  for (const job of jobs) {
    try {
      await syncOneJob(env, job, rowsByJob.get(job.id) ?? []);
    } catch (err) {
      console.error(`ship-dates: sync failed for job ${job.id}`, err);
    }
  }
}

async function syncOneJob(env: ShipDateSyncEnv, job: CandidateJob, rows: { ship_date: string | null }[]): Promise<void> {
  const db = env.DB;
  const scheduleDay = scheduleDayForJob(rows);
  if (!scheduleDay) return;

  const shipment = await db
    .prepare(`SELECT ship_date FROM shipments WHERE job_id = ? AND direction = 'outbound'`)
    .bind(job.id)
    .first<{ ship_date: string | null }>();
  const loads =
    (await db
      .prepare(`SELECT load_number, ship_date, loading_status FROM loading_assignments WHERE job_id = ? AND loading_status <> 'archived'`)
      .bind(job.id)
      .all<BolRedateInputLoad>()).results ?? [];
  const anyLoadShipped = loads.some((l) => SHIPPED_LOAD_STATUSES.includes(String(l.loading_status)));

  const decision = decideOrderShipDate({ current: job.ship_date, scheduleDay, jobStatus: job.status, anyLoadShipped });
  if (decision.kind === "hold") {
    console.info(`ship-dates: INV ${job.invoice_number} is on hold (blank ship date) but scheduled ${scheduleDay} — left alone`);
    return;
  }
  if (decision.kind !== "same" && decision.kind !== "change") return;
  const orderDay = decision.kind === "change" ? decision.to : String(job.ship_date ?? "").trim().slice(0, 10);

  const bols =
    (await db
      .prepare(
        `SELECT id, bol_number, load_number, date, is_master_bol, render_overrides, created_at
           FROM bols WHERE job_id = ? ORDER BY created_at DESC`
      )
      .bind(job.id)
      .all<BolRec>()).results ?? [];

  const stmts: D1PreparedStatement[] = [];
  if (decision.kind === "change") {
    stmts.push(db.prepare(`UPDATE jobs SET ship_date = ?, updated_at = ? WHERE id = ?`).bind(orderDay, now(), job.id));
  }
  const shipmentDay = shipment ? String(shipment.ship_date ?? "").slice(0, 10) : null;
  const shipmentHealed = shipment != null && shipmentDay !== orderDay;
  stmts.push(
    db.prepare(
      `UPDATE shipments SET ship_date = ? WHERE job_id = ? AND direction = 'outbound' AND COALESCE(substr(ship_date,1,10),'') <> ?`
    ).bind(orderDay, job.id, orderDay)
  );

  const redates = pickBolRedates({ orderDay, oneLoadJob: (Number(job.load_count) || 1) <= 1, bols, loads });
  for (const r of redates) {
    const bol = bols.find((b) => b.id === r.id);
    const ov = stripRenderOverrideKey(bol?.render_overrides, "date");
    if (ov.malformed) console.error(`ship-dates: bol ${r.id} render_overrides is malformed JSON — left as-is`);
    stmts.push(
      ov.changed
        ? db.prepare(`UPDATE bols SET date = ?, render_overrides = ? WHERE id = ?`).bind(r.to, ov.value, r.id)
        : db.prepare(`UPDATE bols SET date = ? WHERE id = ?`).bind(r.to, r.id)
    );
  }
  if (stmts.length) await db.batch(stmts);

  // chg-01: one `bol` change warning per re-dated BOL (logistics reprints + verifies). Candidates are
  // already archived_at IS NULL; on-schedule also excludes shipped. System actor → created_by NULL.
  // recordAlerts is best-effort and never throws.
  if (redates.length && isOnSchedule({ status: job.status, archived_at: null })) {
    await recordAlerts(db, redates.map((r) => ({
      job_id: job.id, kind: "bol" as const, source: "ship_date_sync" as const, load_number: r.load_number,
      summary: `Ship day ${dayLabel(r.from)} → ${dayLabel(r.to)} (${loadTag(r.load_number)})`,
      detail: { bol_id: r.id, bol_number: r.bol_number, from: r.from, to: r.to },
      created_by: null,
    })));
  }

  // Alert only on a real change; a shipment-only heal is silent.
  if (decision.kind !== "change" && !redates.length) return;
  const lines: string[] = [];
  if (decision.kind === "change") lines.push(`Order: ${dayLabel(decision.from)} → ${dayLabel(decision.to)}`);
  for (const r of redates) lines.push(`BOL ${r.bol_number ?? r.id}: ${dayLabel(r.from)} → ${dayLabel(r.to)} (reprint)`);
  const message = lines.join("; ");
  const inv = job.invoice_number;
  await dispatchNotification(db, env, "logistics.delivery_time_changed", `Ship date changed — INV ${inv}`, message, "job", job.id);
  await logActivity(
    db, "ship_date.sheet_sync", "job", job.id,
    `Schedule sheet changed ship date — INV ${inv}: ${message}`,
    {
      invoice_number: inv,
      order: decision.kind === "change" ? { from: decision.from, to: decision.to } : null,
      bols: redates,
      shipment: shipmentHealed ? { from: shipmentDay, to: orderDay } : null,
      source: "schedule_sheet",
    },
    null,
  );
}
