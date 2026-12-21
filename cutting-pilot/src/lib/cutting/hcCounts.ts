// src/lib/cutting/hcCounts.ts — hc-01
// Hole Cutter end-of-shift floor counts (holed 8-hole, holed 10-hole, blanks). Pure rules (validation,
// the default shift, which ended shifts are missing a count) plus the one D1 loader that the board API
// and the manager home share. Shifts are lib/tasks/board.ts SHIFTS (1st 06:00–14:30, 2nd 14:00–22:30
// ET); all wall-clock math is America/New_York. Selfchecked in hcCounts.selfcheck.ts.
import type { D1Database } from "@cloudflare/workers-types";
import { SHIFTS, normalizeShift, toMin, type ShiftKey } from "@/lib/tasks/board";
import { etParts } from "@/lib/cutting/shiftRisk";
import { parseStoredUtc } from "@/lib/etDateTime";
import { canUndo } from "@/lib/blockInventory";

export const COUNT_MAX = 9999;
export const NOTE_MAX = 200;
export const RECENT_LIMIT = 10;
/** Days checked for a missing count: today and yesterday (ET). */
export const MISSING_DAYS = 2;
/** End-of-shift windows: a count in [from, to) belongs to the shift that's ending. */
export const END_WINDOWS: Record<ShiftKey, { from: string; to: string }> = {
  "1st": { from: "13:00", to: "14:30" },
  "2nd": { from: "21:30", to: "22:30" },
};

export interface HcCountInput {
  holed_8: number;
  holed_10: number;
  blanks: number;
  shift: ShiftKey | null; // null = use the default
  note: string | null;
}

export type ValidateError = "invalid_count" | "invalid_shift" | "note_too_long";

function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= COUNT_MAX;
}

/** All three counts required: whole numbers 0–9,999 (a string, blank or missing value is refused). */
export function validateCount(body: any): { ok: true; value: HcCountInput } | { ok: false; error: ValidateError; field?: string } {
  for (const f of ["holed_8", "holed_10", "blanks"] as const) {
    if (!isCount(body?.[f])) return { ok: false, error: "invalid_count", field: f };
  }
  let shift: ShiftKey | null = null;
  if (body?.shift !== undefined && body?.shift !== null && body?.shift !== "") {
    if (body.shift !== "1st" && body.shift !== "2nd") return { ok: false, error: "invalid_shift" };
    shift = body.shift;
  }
  let note: string | null = null;
  if (body?.note !== undefined && body?.note !== null) {
    if (typeof body.note !== "string") return { ok: false, error: "note_too_long" };
    const n = body.note.trim();
    if (n.length > NOTE_MAX) return { ok: false, error: "note_too_long" };
    note = n || null;
  }
  return { ok: true, value: { holed_8: body.holed_8, holed_10: body.holed_10, blanks: body.blanks, shift, note } };
}

/**
 * The shift a count belongs to when the operator doesn't pick one: their users.shift if it's 1st / 2nd;
 * else the shift that's ending (13:00–14:30 → 1st, 21:30–22:30 → 2nd); else the shift running now.
 * Outside both shifts: from 22:30 → 2nd (it just ended); before 06:00 → 1st.
 */
export function defaultCountShift(userShift: unknown, etMinutes: number): ShiftKey {
  const own = normalizeShift(userShift);
  if (own) return own;
  for (const s of ["1st", "2nd"] as ShiftKey[]) {
    const w = END_WINDOWS[s];
    if (etMinutes >= toMin(w.from) && etMinutes < toMin(w.to)) return s;
  }
  if (etMinutes >= toMin(SHIFTS["1st"].start) && etMinutes < toMin(SHIFTS["1st"].end)) return "1st";
  if (etMinutes >= toMin(SHIFTS["2nd"].start)) return "2nd";
  return "1st";
}

export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The instant of an ET wall-clock time (DST-safe: tries EST then EDT and keeps the one that round-trips). */
export function etWallToMs(ymd: string, minutes: number): number {
  const [y, m, d] = ymd.split("-").map(Number);
  const base = Date.UTC(y, m - 1, d, 0, minutes);
  for (const offH of [5, 4]) {
    const ms = base + offH * 3_600_000;
    const p = etParts(new Date(ms));
    if (p.ymd === ymd && p.minutes === minutes) return ms;
  }
  return base + 5 * 3_600_000;
}

export interface RunSpan { started_at: string; ended_at: string | null }
export interface CountKey { count_date: string; shift: string }
export interface MissingShift { date: string; shift: ShiftKey }

/**
 * Shifts (today and yesterday, ET) that have ended, had at least one Hole Cutter run overlapping them
 * (a still-open run counts up to now), and have no live count for that date and shift. Oldest first.
 * `counts` must already exclude voided rows.
 */
export function missingShifts(nowMs: number, runs: RunSpan[], counts: CountKey[]): MissingShift[] {
  const today = etParts(new Date(nowMs)).ymd;
  const have = new Set(counts.map((c) => `${c.count_date}|${c.shift}`));
  const spans = runs
    .map((r) => ({ s: parseStoredUtc(r.started_at), e: r.ended_at ? parseStoredUtc(r.ended_at) : nowMs }))
    .filter((x): x is { s: number; e: number } => x.s != null && x.e != null);
  const out: MissingShift[] = [];
  for (let back = MISSING_DAYS - 1; back >= 0; back--) {
    const date = addDaysYmd(today, -back);
    for (const shift of ["1st", "2nd"] as ShiftKey[]) {
      const start = etWallToMs(date, toMin(SHIFTS[shift].start));
      const end = etWallToMs(date, toMin(SHIFTS[shift].end));
      if (nowMs < end) continue;
      if (have.has(`${date}|${shift}`)) continue;
      if (!spans.some((x) => x.s < end && x.e > start)) continue;
      out.push({ date, shift });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ D1

export interface HcCountRow {
  id: string;
  count_date: string;
  shift: ShiftKey;
  holed_8: number;
  holed_10: number;
  blanks: number;
  note: string | null;
  operator_id: string;
  operator_name: string | null;
  created_at: string;
}

export interface HcCountView extends Omit<HcCountRow, "operator_id"> {
  can_undo: boolean;
}

export interface HcCountsState {
  latest: HcCountView | null;
  recent: HcCountView[];
  missing: MissingShift[];
}

const storedNow = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

/** Latest live count, the last 10 live counts, and the missing shifts. `actor` decides can_undo. */
export async function loadHcCounts(
  DB: D1Database,
  nowMs: number,
  actor: { id: string; isManager: boolean } = { id: "", isManager: false }
): Promise<HcCountsState> {
  const today = etParts(new Date(nowMs)).ymd;
  const firstDay = addDaysYmd(today, -(MISSING_DAYS - 1));
  // Runs that could overlap a shift in the window: started within the last 3 days, or still open.
  const since = storedNow(nowMs - 3 * 86_400_000);
  const [recentRes, keysRes, runsRes] = await DB.batch([
    DB.prepare(
      `SELECT id, count_date, shift, holed_8, holed_10, blanks, note, operator_id, operator_name, created_at
         FROM hc_counts WHERE voided_at IS NULL ORDER BY created_at DESC LIMIT ?`
    ).bind(RECENT_LIMIT),
    DB.prepare(
      `SELECT count_date, shift FROM hc_counts WHERE voided_at IS NULL AND count_date >= ? AND count_date <= ?`
    ).bind(firstDay, today),
    DB.prepare(
      `SELECT started_at, ended_at FROM chunk_sessions
        WHERE board = 'hc' AND (started_at >= ? OR status = 'open')`
    ).bind(since),
  ]);
  const recent = ((recentRes.results ?? []) as unknown as HcCountRow[]).map(({ operator_id, ...r }) => ({
    ...r,
    can_undo: canUndo({ operator_id, created_at: r.created_at, voided_at: null }, actor, nowMs),
  }));
  return {
    latest: recent[0] ?? null,
    recent,
    missing: missingShifts(nowMs, (runsRes.results ?? []) as unknown as RunSpan[], (keysRes.results ?? []) as unknown as CountKey[]),
  };
}
