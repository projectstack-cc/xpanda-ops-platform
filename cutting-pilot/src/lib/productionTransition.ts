// src/lib/productionTransition.ts
// Transition blocks (mold-01): a block made while the mold changes density and / or type (RC or V).
// It sits on the NEW sheet, is counted apart from good blocks and never counts toward the schedule.
// Parsing + count wording shared by the API routes and the UI, plus the two server-side lookups.

import type { D1Database } from "@cloudflare/workers-types";

export const TRANSITION_NOTE_MAX = 200;

export type TransitionUsable = 0 | 1 | null; // null = not decided yet

// undefined = not a valid value (the route answers 400 invalid_param).
export function parseTransitionFlag(v: unknown): boolean | undefined {
  if (v === true || v === 1) return true;
  if (v === false || v === 0 || v === null || v === undefined) return false;
  return undefined;
}
export function parseTransitionUsable(v: unknown): TransitionUsable | undefined {
  if (v === null || v === undefined || v === "") return null;
  if (v === true || v === 1) return 1;
  if (v === false || v === 0) return 0;
  return undefined;
}
// Trimmed note, blank → null. undefined = not text, or too long.
export function parseTransitionNote(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (s.length > TRANSITION_NOTE_MAX) return undefined;
  return s || null;
}

// "52", or "52 + 2 transition" when there is at least one. `word` is production.transition.count.
export function withTransitions(good: number, transitions: number | null | undefined, word: string): string {
  return transitions ? `${good} + ${transitions} ${word}` : String(good);
}

// Good / transition split of a block list. Pounds are good blocks only.
export function splitBlocks<T extends { transition?: number | null; block_weight_lbs: number | null }>(blocks: T[]) {
  const good = blocks.filter((b) => !b.transition);
  return {
    good,
    transitions: blocks.length - good.length,
    lbs: good.reduce((s, b) => s + (b.block_weight_lbs ?? 0), 0),
  };
}

// The block type the mold is changing from: required, an active block_type, not the sheet's own.
export async function checkTransitionFrom(
  DB: D1Database,
  from: unknown,
  sheetType: string | null
): Promise<{ ok: true; from: string } | { ok: false; error: "transition_from_required" | "transition_from_same" }> {
  const value = typeof from === "string" ? from.trim() : "";
  if (!value) return { ok: false, error: "transition_from_required" };
  if (value === sheetType) return { ok: false, error: "transition_from_same" };
  const option = await DB.prepare(
    `SELECT id FROM production_options WHERE kind = 'block_type' AND value = ? AND active = 1`
  ).bind(value).first<{ id: string }>();
  return option ? { ok: true, from: value } : { ok: false, error: "transition_from_required" };
}

// Lot of the last block on the most recent other sheet of that type, so both beads stay traceable.
// Only sheets opened up to this one count (a later sheet can't be what the mold changed from), and a
// sheet with no blocks is passed over: nothing was molded on it.
export async function transitionFromLot(
  DB: D1Database,
  sheet: { id: string; created_at: string },
  from: string
): Promise<string | null> {
  const row = await DB.prepare(
    `SELECT b.lot_no FROM production_molding_blocks b
       JOIN production_molding_sessions s ON s.id = b.session_id
      WHERE s.block_type = ? AND s.id <> ? AND s.deleted_at IS NULL AND s.created_at <= ?
      ORDER BY s.created_at DESC, s.id DESC, b.created_at DESC, b.rowid DESC LIMIT 1`
  ).bind(from, sheet.id, sheet.created_at).first<{ lot_no: string | null }>();
  return row?.lot_no ?? null;
}
