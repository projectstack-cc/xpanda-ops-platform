// src/lib/schedule-ingest.ts
// Ingests the human-managed Google-Sheet schedule into `schedule_rows` (see
// DB_Migrations/schedule-board.sql). Runs unattended on a Cloudflare Cron Trigger — no
// user session, no X-User-* identity, no cookies.
import type { D1Database } from "@cloudflare/workers-types";
import * as XLSX from "xlsx";
import { getAccessToken, type GoogleAuthEnv } from "./google-auth";
import type { PushEnv } from "./push";
import { syncLoadTimesForJobs } from "./loadTimesSync";
import { syncShipDatesFromSchedule } from "./shipDateSync";
import { etNowWallClock } from "@/lib/etDateTime";
import { windowWeekTabs } from "@/lib/schedule/rollingWindow";

// dlv-02: PushEnv's optional VAPID keys ride along so the per-load delivery-time sync can push its
// change alerts (custom-worker.ts passes the full Worker env).
export interface ScheduleEnv extends GoogleAuthEnv, PushEnv {
  DB: D1Database;
  SCHEDULE_SHEET_ID: string;
}

export interface ParsedRow {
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
}

const DAY_NAMES = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"] as const;
type DayName = (typeof DAY_NAMES)[number];
// PENDING removed from the captured sections by request — see parseSchedule's PENDING
// handling below. The sheet's own PENDING block stays the source of truth for that list.
type Section = DayName;

// Base invoice + optional replacement suffix (sched-r-01). Numeric load suffixes (-001) are NOT
// captured — multi-day splits must still reduce to the base invoice (see upsert docblock below).
const INV_REGEX = /INV\s*(\d+)(?:\s*-\s*(R\d?)\b)?/i;

/** Invoice key for a schedule-sheet col F cell: "4639", "4639-R", "4639-R2", or null. */
export function parseScheduleInvoice(raw: string | null | undefined): string | null {
  const m = String(raw ?? "").match(INV_REGEX);
  if (!m) return null;
  return m[2] ? `${m[1]}-${m[2].toUpperCase()}` : m[1];
}

const CONTINUATION_MARKER = "^^^";
const JOBS_LOOKUP_CHUNK = 90; // D1 100-bound-param ceiling

// ─── Ship-week tab names ──────────────────────────────────────────────────────

/** Monday-anchored `M-D-YY` names for the current and next ship weeks (e.g. "7-20-26"). */
export function currentAndNextShipWeekTabs(now: Date): [string, string] {
  const monday = mondayOf(now);
  const nextMonday = addUtcDays(monday, 7);
  return [formatTabName(monday), formatTabName(nextMonday)];
}

function mondayOf(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  return addUtcDays(d, diff);
}

function addUtcDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function formatTabName(monday: Date): string {
  const m = monday.getUTCMonth() + 1;
  const d = monday.getUTCDate();
  const y = monday.getUTCFullYear() % 100;
  return `${m}-${d}-${String(y).padStart(2, "0")}`;
}

function parseTabName(tab: string): Date | null {
  const m = tab.match(/^(\d{1,2})-(\d{1,2})-(\d{2})$/);
  if (!m) return null;
  const [, mo, da, yr] = m;
  return new Date(Date.UTC(2000 + Number(yr), Number(mo) - 1, Number(da)));
}

// ─── Drive file fetch + XLSX parse ─────────────────────────────────────────────
//
// The source file is an uploaded Excel workbook kept in "Office compatibility mode" in
// Drive (mimeType application/vnd.openxmlformats-officedocument.spreadsheetml.sheet), NOT a
// converted native Google Sheet — confirmed live: Sheets API v4 flatly refuses it
// (400 FAILED_PRECONDITION "must not be an Office file"). Converting the file once would
// dodge that, but the sheet's human updater habitually re-uploads a fresh .xlsx over the
// same file, which reverts it to Office format and would break the poller again. Reading
// the raw bytes via the Drive API instead is format-agnostic — it doesn't care whether the
// file is a native Sheet or an Office file, so it survives every future re-upload.
// Requires the `drive.readonly` OAuth scope (broader than `spreadsheets.readonly` — see
// google-auth.ts; the token-exchange code itself didn't need to change, only the scope
// baked into the refresh token at consent time).
//
// The live workbook carries 190+ historical tabs (one per ship-week back to late 2024).
// XLSX.read() fully parses every sheet by default — confirmed live via wrangler tail: the
// scheduled handler was hitting Cloudflare's CPU time limit and getting killed before a
// single row was written, every single poll. The `sheets` read option restricts actual
// parsing to the named tabs (SheetNames still lists everything, but only the requested tabs —
// two, or three Fri–Sun for the TV's rolling window (sched-roll-01) — get decompressed+parsed) — cut local benchmark parse time from ~16s to ~5s for the same file.

/**
 * One Drive API file download (`alt=media`) for the whole workbook, then each requested
 * ship-week tab is looked up as a sheet name within it. A download/parse failure is logged
 * and yields an empty map, so callers skip pruning for both weeks rather than wiping the
 * board on a transient Google error. A single missing tab (e.g. next week not created yet)
 * is NOT a failure — it's simply absent from the map, so only that week skips pruning.
 */
export async function fetchSheetTabs(
  env: ScheduleEnv,
  token: string,
  tabs: string[]
): Promise<Map<string, string[][]>> {
  const result = new Map<string, string[][]>();
  const url = `https://www.googleapis.com/drive/v3/files/${env.SCHEDULE_SHEET_ID}?alt=media`;

  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      const text = await res.text();
      console.error(`schedule-ingest: Drive file download failed (${res.status}): ${text}`);
      return result;
    }

    const bytes = await res.arrayBuffer();
    const workbook = XLSX.read(bytes, { type: "array", sheets: tabs });

    for (const tab of tabs) {
      const sheet = workbook.Sheets[tab];
      if (!sheet) continue; // tab not created yet — absent from map, not a failure
      const rows = XLSX.utils.sheet_to_json<string[]>(sheet, {
        header: 1,
        raw: false,
        defval: "",
      });
      result.set(tab, rows);
    }
  } catch (err) {
    console.error("schedule-ingest: Drive file download/parse threw", err);
  }

  return result;
}

// ─── Sheet parsing ────────────────────────────────────────────────────────────

function cell(row: string[], index: number): string {
  return (row[index] ?? "").toString().trim();
}

function textOrNull(raw: string): string | null {
  if (!raw || raw === CONTINUATION_MARKER) return null;
  return raw;
}

function numOrNull(raw: string): number | null {
  if (!raw || raw === CONTINUATION_MARKER) return null;
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function shipDateFor(shipWeek: string, day: Section): string | null {
  const monday = parseTabName(shipWeek);
  if (!monday) return null;
  const offset = DAY_NAMES.indexOf(day);
  return addUtcDays(monday, offset).toISOString().slice(0, 10);
}

// Confirmed against live data: a totals row above the real MONDAY header reads "PENDING
// DELIVERIES @ BOTTOM" — a bare `includes("PENDING")` matches that too. Harmless today (the
// real MONDAY header on the very next row overrides it before any order row is processed),
// but fragile. The real section header reads "PENDING DATE OF DELIVERY PER SALES LEAD
// LISTED's customer listed" — match that specific phrase instead.
const PENDING_HEADER_PHRASE = "PENDING DATE OF DELIVERY";

/** A day-section header, the PENDING boundary, or null (an order row / anything else). */
function sectionHeader(row: string[]): DayName | "PENDING" | null {
  for (const raw of row) {
    const v = (raw ?? "").toString().trim().toUpperCase();
    if (!v) continue;
    if ((DAY_NAMES as readonly string[]).includes(v)) return v as DayName;
    if (v.includes(PENDING_HEADER_PHRASE)) return "PENDING";
  }
  return null;
}

/**
 * Section-header state machine: MONDAY..FRIDAY rows open a day section; order rows
 * underneath belong to whichever section is currently open. A PENDING DATE OF DELIVERY row
 * closes capture for the rest of the tab — those orders have no confirmed ship date and are
 * intentionally not shown on the board (removed by request; the sheet itself stays the
 * source of truth for that list). Rows with no parseable INV# are skipped — they can't join
 * and can't key `schedule_rows`.
 */
export function parseSchedule(rows: string[][], shipWeek: string): ParsedRow[] {
  const out: ParsedRow[] = [];
  let currentSection: Section | null = null;
  let sortOrder = 0;

  for (const row of rows) {
    const header = sectionHeader(row);
    if (header === "PENDING") {
      currentSection = null; // stop capturing for the rest of this tab
      continue;
    }
    if (header) {
      currentSection = header;
      sortOrder = 0;
      continue;
    }
    if (!currentSection) continue; // nothing captured before the first section header, or past PENDING

    const rawDeliveryTime = cell(row, 5); // col F
    const invoiceNumber = parseScheduleInvoice(rawDeliveryTime);
    if (!invoiceNumber) continue; // no INV# — can't join, can't key

    out.push({
      invoice_number: invoiceNumber,
      ship_week: shipWeek,
      ship_date: shipDateFor(shipWeek, currentSection),
      day_of_week: currentSection,
      sort_order: sortOrder++,
      customer: textOrNull(cell(row, 1)),
      load_count: numOrNull(cell(row, 2)),
      method: textOrNull(cell(row, 3)),
      location: textOrNull(cell(row, 4)),
      delivery_time: rawDeliveryTime || null,
      carrier: textOrNull(cell(row, 6)),
      total_bdft: numOrNull(cell(row, 7)),
      scrap_pickup: textOrNull(cell(row, 8)),
      sheet_status: textOrNull(cell(row, 9)),
    });
  }

  return out;
}

// ─── Match + upsert ───────────────────────────────────────────────────────────

interface JobLookupRow {
  id: string;
  invoice_number: string;
}

interface ExistingScheduleRow {
  id: number;
  invoice_number: string;
  ship_week: string;
  day_of_week: string;
}

// Sized to roughly one ship-week's worth of order rows (the file's own realistic-volume
// assumption — see JOBS_LOOKUP_CHUNK above), so a single batch failure's blast radius is at
// most one week rather than the whole run, and to stay comfortably clear of any D1 per-batch
// ceiling. Not the same constraint JOBS_LOOKUP_CHUNK guards (bound-param count on one
// statement) — reused as a chunk size purely for a familiar, already-justified number.
const WRITE_BATCH_CHUNK = 90;

function scheduleRowKey(row: { invoice_number: string; ship_week: string; day_of_week: string }): string {
  return `${row.invoice_number}::${row.ship_week}::${row.day_of_week}`;
}

/**
 * Matches parsed rows to `jobs.invoice_number`, upserts into `schedule_rows` by
 * (invoice_number, ship_week, day_of_week), and prunes rows no longer present for weeks
 * actually fetched this run. The key includes `day_of_week` — NOT just (invoice_number,
 * ship_week) — because a single large order routinely splits its base invoice across
 * multiple delivery days within the same week (confirmed live: "INV 4203-001 thru 003" on
 * Tuesday and "INV 4203-004 thru 007" on Wednesday both reduce to base invoice 4203 under the
 * INV regex; a two-field key would have silently dropped one row every poll). Replacement
 * suffixes (`-R`, `-R2`) are the one exception and stay on the key (sched-r-01), so a replacement
 * row links to its own `NNNN-R` job and never to the original order.
 * `schedule_rows` has no UNIQUE constraint for this (see 1/5), so the upsert-or-insert decision
 * is still made in application code — but as ONE pre-fetched snapshot of existing rows for the
 * fetched weeks, not a SELECT per row. If two parsed rows this run land on the same key (the
 * INV-split case above, but on the SAME day rather than split across days), the later one wins
 * — matching the pre-batch code's outcome, where each same-key row in turn overwrote whatever
 * the previous one had just written. All per-row INSERT/UPDATE statements (and the per-week
 * DELETE prune, which must run only after every upsert above it has landed — same mark-and-sweep
 * ordering as before, just batched instead of sequential awaits) are built as prepared-but-
 * unexecuted D1 statements and submitted via `db.batch()`, chunked at WRITE_BATCH_CHUNK, instead
 * of one `await ...run()` per row/delete. Same rows in, same rows out — only the number of D1
 * round trips changes (previously up to ~2 per row plus 1 per week; now ~1 batch call per
 * WRITE_BATCH_CHUNK rows plus 1 for the prunes).
 */
export async function matchAndUpsert(
  db: D1Database,
  parsedRows: ParsedRow[],
  fetchedShipWeeks: string[]
): Promise<void> {
  const pollTimestamp = new Date().toISOString();

  // Last-one-wins de-dup on the upsert key, mirroring what the old sequential
  // select-then-write loop produced when a run parsed two rows for the same key.
  const dedupedByKey = new Map<string, ParsedRow>();
  for (const row of parsedRows) dedupedByKey.set(scheduleRowKey(row), row);
  const dedupedRows = Array.from(dedupedByKey.values());

  const jobIdByInvoice = await lookupJobIds(db, dedupedRows.map((r) => r.invoice_number));
  const existingIdByKey = await lookupExistingRows(db, fetchedShipWeeks);

  const writeStatements = dedupedRows.map((row) => {
    const matchJobId = jobIdByInvoice.get(row.invoice_number) ?? null;
    const existingId = existingIdByKey.get(scheduleRowKey(row));
    return existingId
      ? buildUpdateStatement(db, row, matchJobId, pollTimestamp, existingId)
      : buildInsertStatement(db, row, matchJobId, pollTimestamp);
  });

  for (let i = 0; i < writeStatements.length; i += WRITE_BATCH_CHUNK) {
    const chunk = writeStatements.slice(i, i + WRITE_BATCH_CHUNK);
    if (chunk.length) await db.batch(chunk);
  }

  const deleteStatements = fetchedShipWeeks.map((shipWeek) =>
    db
      .prepare(`DELETE FROM schedule_rows WHERE ship_week = ? AND last_seen_at < ?`)
      .bind(shipWeek, pollTimestamp)
  );
  if (deleteStatements.length) await db.batch(deleteStatements);
}

async function lookupJobIds(db: D1Database, invoiceNumbers: string[]): Promise<Map<string, string>> {
  const jobIdByInvoice = new Map<string, string>();
  const distinct = Array.from(new Set(invoiceNumbers));

  for (let i = 0; i < distinct.length; i += JOBS_LOOKUP_CHUNK) {
    const chunk = distinct.slice(i, i + JOBS_LOOKUP_CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await db
      .prepare(`SELECT id, invoice_number FROM jobs WHERE invoice_number IN (${placeholders})`)
      .bind(...chunk)
      .all<JobLookupRow>();
    for (const row of results ?? []) {
      jobIdByInvoice.set(row.invoice_number.trim(), row.id);
    }
  }

  return jobIdByInvoice;
}

/** One pre-fetch of every existing `schedule_rows` row for the fetched weeks, replacing the
 * old per-row `SELECT ... WHERE invoice_number = ? AND ship_week = ? AND day_of_week = ?`. */
async function lookupExistingRows(db: D1Database, shipWeeks: string[]): Promise<Map<string, number>> {
  const existingIdByKey = new Map<string, number>();
  if (shipWeeks.length === 0) return existingIdByKey;

  const placeholders = shipWeeks.map(() => "?").join(",");
  const { results } = await db
    .prepare(
      `SELECT id, invoice_number, ship_week, day_of_week FROM schedule_rows WHERE ship_week IN (${placeholders})`
    )
    .bind(...shipWeeks)
    .all<ExistingScheduleRow>();
  for (const row of results ?? []) {
    existingIdByKey.set(scheduleRowKey(row), row.id);
  }

  return existingIdByKey;
}

function buildUpdateStatement(
  db: D1Database,
  row: ParsedRow,
  matchJobId: string | null,
  lastSeenAt: string,
  existingId: number
) {
  return db
    .prepare(
      `UPDATE schedule_rows SET
         ship_date = ?, day_of_week = ?, sort_order = ?, customer = ?, load_count = ?,
         method = ?, location = ?, delivery_time = ?, carrier = ?, total_bdft = ?,
         scrap_pickup = ?, sheet_status = ?, match_job_id = ?, last_seen_at = ?
       WHERE id = ?`
    )
    .bind(
      row.ship_date,
      row.day_of_week,
      row.sort_order,
      row.customer,
      row.load_count,
      row.method,
      row.location,
      row.delivery_time,
      row.carrier,
      row.total_bdft,
      row.scrap_pickup,
      row.sheet_status,
      matchJobId,
      lastSeenAt,
      existingId
    );
}

function buildInsertStatement(
  db: D1Database,
  row: ParsedRow,
  matchJobId: string | null,
  lastSeenAt: string
) {
  return db
    .prepare(
      `INSERT INTO schedule_rows
         (invoice_number, ship_week, ship_date, day_of_week, sort_order, customer,
          load_count, method, location, delivery_time, carrier, total_bdft,
          scrap_pickup, sheet_status, match_job_id, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.invoice_number,
      row.ship_week,
      row.ship_date,
      row.day_of_week,
      row.sort_order,
      row.customer,
      row.load_count,
      row.method,
      row.location,
      row.delivery_time,
      row.carrier,
      row.total_bdft,
      row.scrap_pickup,
      row.sheet_status,
      matchJobId,
      lastSeenAt
    );
}

// ─── Orchestration ────────────────────────────────────────────────────────────

/**
 * Full poll run: refresh token → fetch the current and next ship-week tabs, plus any week the
 * Schedule TV's rolling 7-ship-day window reaches (the week after next, Fri–Sun; sched-roll-01)
 * → parse → match/upsert/prune.
 */
export async function runSchedulePoll(env: ScheduleEnv): Promise<void> {
  const token = await getAccessToken(env);
  const tabs = Array.from(new Set([
    ...currentAndNextShipWeekTabs(new Date()),
    ...windowWeekTabs(etNowWallClock().date),
  ]));
  const sheetData = await fetchSheetTabs(env, token, tabs);

  const parsedRows: ParsedRow[] = [];
  for (const [tab, rows] of Array.from(sheetData.entries())) {
    parsedRows.push(...parseSchedule(rows, tab));
  }

  await matchAndUpsert(env.DB, parsedRows, Array.from(sheetData.keys()));
  await syncLoadTimesForJobs(env).catch((err) => console.error("load-times: sync failed", err));
  // ship-days-02: order ship date + unshipped BOL dates follow the schedule. Runs AFTER the load-times
  // sync so the ship-days-01 triggers have already mirrored each load's day onto loading_assignments.
  await syncShipDatesFromSchedule(env, Array.from(sheetData.keys())).catch((err) =>
    console.error("ship-dates: sync failed", err)
  );
}
