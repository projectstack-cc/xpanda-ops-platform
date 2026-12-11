// src/app/api/schedule-board/route.ts  →  GET /v2/api/schedule-board
// Read-only: returns the current + next ship-week schedule, grouped one day-entry per
// calendar date, each row carrying a live-derived status. Ingestion (2/5) already populated
// schedule_rows; this route never writes to it. (The PENDING/no-confirmed-date block was
// captured and shown here originally — removed by request; schedule-ingest.ts no longer
// captures those rows at all, the sheet itself stays the source of truth for that list.)
import { NextResponse } from "next/server";
import type { D1Database } from "@cloudflare/workers-types";
import { getEnv } from "@/lib/db";
import { currentAndNextShipWeekTabs } from "@/lib/schedule-ingest";
import { etNowWallClock } from "@/lib/etDateTime";
import { rollingWindowDates, windowWeekTabs } from "@/lib/schedule/rollingWindow";
import { deriveStatuses, type ScheduleStatus } from "@/lib/schedule-status";
import { fetchLiveLoadByJob, isLiveLoadCarrier } from "@/lib/logistics/liveLoad";

const GROUP_CHUNK = 90; // D1 100-bound-param ceiling — same approach as deriveStatuses' allByJobIds

// jobs.trailer_group_id, resolved for the matched job set in one batch (chunked), alongside
// status derivation — not from schedule_rows, which doesn't carry it. Local to this route
// (mirrors deriveStatuses' chunking rather than importing it — schedule-status.ts is untouched
// by this prompt).
async function fetchGroupIds(db: D1Database, jobIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < jobIds.length; i += GROUP_CHUNK) {
    const chunk = jobIds.slice(i, i + GROUP_CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await db
      .prepare(
        `SELECT id, trailer_group_id FROM jobs WHERE id IN (${placeholders}) AND trailer_group_id IS NOT NULL`
      )
      .bind(...chunk)
      .all<{ id: string; trailer_group_id: string }>();
    for (const row of results ?? []) out.set(row.id, row.trailer_group_id);
  }
  return out;
}

// Shift assignments from job_shifts, resolved for the matched job set in one batch (chunked).
// Returns Map<job_id, string[]> (e.g. { "abc123": ["1st","2nd"] }).
async function fetchShiftsByJob(
  db: D1Database,
  jobIds: string[]
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < jobIds.length; i += GROUP_CHUNK) {
    const chunk = jobIds.slice(i, i + GROUP_CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await db
      .prepare(
        `SELECT job_id, shift FROM job_shifts WHERE job_id IN (${placeholders})`
      )
      .bind(...chunk)
      .all<{ job_id: string; shift: string }>();
    for (const row of results ?? []) {
      const list = out.get(row.job_id) ?? [];
      if (!list.includes(row.shift)) list.push(row.shift);
      out.set(row.job_id, list);
    }
  }
  return out;
}

// P383: effective HB chunks required per matched job = COALESCE(manual guillotine override,
// geometry). Mirrors fetchGroupIds' chunking; local to this route.
async function fetchChunksByJob(db: D1Database, jobIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < jobIds.length; i += GROUP_CHUNK) {
    const chunk = jobIds.slice(i, i + GROUP_CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await db
      .prepare(
        `SELECT j.id AS job_id,
                COALESCE(
                  (SELECT cpl.qty_target FROM cut_plan_lines cpl
                    WHERE cpl.job_id = j.id AND cpl.line IN ('Main Line','Blue Line')
                      AND cpl.source = 'manual' AND cpl.qty_target IS NOT NULL
                    LIMIT 1),
                  -- hbplan-01: a saved custom chunk list's total wins over the geometry count, only
                  -- while the job is still HB. json_valid guards json_extract (it throws on bad JSON).
                  CASE WHEN j.hb_chunks_required IS NULL THEN NULL
                       ELSE COALESCE(CASE WHEN json_valid(j.hb_chunk_plan) THEN json_extract(j.hb_chunk_plan,'$.total') END, j.hb_chunks_required) END
                ) AS chunks
           FROM jobs j
          WHERE j.id IN (${placeholders})`
      )
      .bind(...chunk)
      .all<{ job_id: string; chunks: number | null }>();
    for (const row of results ?? []) {
      if (row.chunks != null) out.set(row.job_id, Number(row.chunks));
    }
  }
  return out;
}

interface ScheduleRowDb {
  invoice_number: string;
  ship_week: string;
  ship_date: string | null;
  day_of_week: string;
  sort_order: number;
  customer: string | null;
  load_count: number | null;
  method: string | null;
  location: string | null;
  delivery_time: string | null;
  carrier: string | null;
  total_bdft: number | null;
  scrap_pickup: string | null;
  sheet_status: string | null;
  match_job_id: string | null;
  last_seen_at: string;
}

interface ScheduleBoardRow {
  invoice_number: string;
  customer: string | null;
  load_count: number | null;
  method: string | null;
  location: string | null;
  delivery_time: string | null;
  carrier: string | null;
  total_bdft: number | null;
  scrap_pickup: string | null;
  status: ScheduleStatus | null;
  progress_pct: number | null;
  loads_done: number | null;
  loads_total: number | null;
  cutting_status: "Cutting" | "In Production" | null;
  cutting_pct: number | null;
  unmatched: boolean;
  sheet_status: string | null;
  job_id: string | null;
  trailer_group_id: string | null;
  chunks_required: number | null;
  live_load: boolean;
  live_loads: number[] | null;
  live_times: Record<number, string> | null;
  shifts: string[];
}

interface DayGroup {
  ship_week: string | null;
  day_of_week: string;
  ship_date: string | null;
  rows: ScheduleBoardRow[];
}

export async function GET() {
  const { DB } = await getEnv();
  try {
    const [currentTab, nextTab] = currentAndNextShipWeekTabs(new Date());
    // sched-roll-01: the TV's rolling 7-ship-day window (ET) and every tab it spans. The desk keeps
    // filtering by `weeks`, so extra-week day groups are invisible to it.
    const etToday = etNowWallClock().date;
    const windowDates = rollingWindowDates(etToday);
    const queryTabs = Array.from(new Set([currentTab, nextTab, ...windowWeekTabs(etToday)]));

    const { results } = await DB.prepare(
      `SELECT invoice_number, ship_week, ship_date, day_of_week, sort_order, customer,
              load_count, method, location, delivery_time, carrier, total_bdft,
              scrap_pickup, sheet_status, match_job_id, last_seen_at
       FROM schedule_rows
       WHERE ship_week IN (${queryTabs.map(() => "?").join(", ")})
       ORDER BY ship_week ASC, sort_order ASC`
    )
      .bind(...queryTabs)
      .all<ScheduleRowDb>();

    const rows = results ?? [];

    // Real sheet-pull time, distinct from generated_at (render/response time below).
    let sourceUpdatedAt: string | null = null;
    for (const row of rows) {
      if (!sourceUpdatedAt || row.last_seen_at > sourceUpdatedAt) sourceUpdatedAt = row.last_seen_at;
    }
    const jobIds = Array.from(
      new Set(rows.map((r) => r.match_job_id).filter((id): id is string => !!id))
    );
    const [statusByJobId, groupIdByJobId, chunksByJobId, shiftsByJobId, liveByJobId] = await Promise.all([
      deriveStatuses(DB, jobIds),
      fetchGroupIds(DB, jobIds),
      fetchChunksByJob(DB, jobIds),
      fetchShiftsByJob(DB, jobIds),
      fetchLiveLoadByJob(DB, jobIds),
    ]);

    // One entry per calendar date (ship_date is unique across the fetched weeks, 2–3 of them — they
    // never overlap — so this never collides two different weekdays together).
    const groups = new Map<string, DayGroup>();
    for (const row of rows) {
      const key = `${row.ship_week}::${row.ship_date}`;

      if (!groups.has(key)) {
        groups.set(key, {
          ship_week: row.ship_week,
          day_of_week: row.day_of_week,
          ship_date: row.ship_date,
          rows: [],
        });
      }

      const unmatched = !row.match_job_id;
      const derived = unmatched ? null : statusByJobId.get(row.match_job_id!) ?? null;
      groups.get(key)!.rows.push({
        invoice_number: row.invoice_number,
        customer: row.customer,
        load_count: row.load_count,
        method: row.method,
        location: row.location,
        delivery_time: row.delivery_time,
        carrier: row.carrier,
        total_bdft: row.total_bdft,
        scrap_pickup: row.scrap_pickup,
        status: unmatched ? null : (derived?.status ?? "Not Started"),
        progress_pct: derived?.progressPct ?? null,
        loads_done: derived?.loadsDone ?? null,
        loads_total: derived?.loadsTotal ?? null,
        cutting_status: derived?.cuttingStatus ?? null,
        cutting_pct: derived?.cuttingPct ?? null,
        unmatched,
        sheet_status: row.sheet_status,
        job_id: row.match_job_id,
        trailer_group_id: unmatched ? null : groupIdByJobId.get(row.match_job_id!) ?? null,
        chunks_required: unmatched ? null : chunksByJobId.get(row.match_job_id!) ?? null,
        // live-01: a matched row follows the platform job (carrier + per-load overrides), not the
        // sheet; an unmatched row falls back to the sheet's carrier/method text.
        live_load: unmatched
          ? isLiveLoadCarrier(row.carrier, row.method)
          : liveByJobId.get(row.match_job_id!)?.live ?? false,
        live_loads: unmatched ? null : liveByJobId.get(row.match_job_id!)?.live_loads ?? [],
        // live-03: arrival display per live load; null when unmatched (no platform job to hold it).
        live_times: unmatched ? null : liveByJobId.get(row.match_job_id!)?.live_times ?? {},
        // sched-shifts-02: hide shift chips once cutting is complete (see isCuttingComplete in
        // lib/schedule-status.ts). Keys on completion, not the status label, so a job that is
        // Loading after cutting finished clears, while one loading-but-still-cutting keeps its
        // chips. Display-only; job_shifts rows are untouched.
        shifts:
          unmatched || derived?.cuttingComplete
            ? []
            : shiftsByJobId.get(row.match_job_id!) ?? [],
      });
    }

    // Chronological by calendar date.
    const days = Array.from(groups.values()).sort((a, b) =>
      (a.ship_date ?? "").localeCompare(b.ship_date ?? "")
    );

    const { results: birthdayRows } = await DB.prepare(
      `SELECT name, birth_month AS month, birth_day AS day
       FROM employee_birthdays
       ORDER BY birth_month, birth_day`
    ).all<{ name: string; month: number; day: number }>();

    return NextResponse.json({
      generated_at: new Date().toISOString(),
      source_updated_at: sourceUpdatedAt,
      weeks: [currentTab, nextTab],
      window: windowDates,
      days,
      birthdays: birthdayRows ?? [],
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
