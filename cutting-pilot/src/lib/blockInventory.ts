// src/lib/blockInventory.ts — inv-02
// Block deductions: an operator on a cutting board deducts each molded block from inventory, one at
// a time, by block type + block ID (`MM/DD-XX`). The ID is checked against the molding log first.
// Pure parts (match rule, undo window, boards) are exercised by blockInventory.selfcheck.ts; the D1
// lookups below are server-only.
import type { D1Database } from "@cloudflare/workers-types";
import { blockNoCutoff } from "./productionBlockNo";

export const DEDUCT_BOARDS = ["cc", "main", "blue"] as const;
export type DeductBoard = (typeof DEDUCT_BOARDS)[number];
export function isDeductBoard(v: unknown): v is DeductBoard {
  return typeof v === "string" && (DEDUCT_BOARDS as readonly string[]).includes(v);
}

export const MATCH_STATUSES = ["matched", "not_found", "type_mismatch", "already_used"] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

// An operator may undo their own deduction this long after making it; a cutting manager any time.
export const UNDO_WINDOW_MS = 15 * 60_000;

export interface FoundBlock {
  id: string;
  block_type: string | null; // the molding sheet's type
}
export interface ActiveUse {
  created_at: string;
  operator_name: string | null;
}

// The rule, in order: no block → not_found; another type → type_mismatch; already deducted (and not
// undone) → already_used; else matched.
export function matchStatus(found: FoundBlock | null, picked: string, use: ActiveUse | null): MatchStatus {
  if (!found) return "not_found";
  if ((found.block_type ?? "") !== picked) return "type_mismatch";
  if (use) return "already_used";
  return "matched";
}

// Stored `YYYY-MM-DD HH:MM:SS[.mmm]` (UTC) → ms.
function storedMs(ts: string): number {
  return Date.parse(ts.replace(" ", "T") + "Z");
}

export function canUndo(
  row: { operator_id: string; created_at: string; voided_at: string | null },
  actor: { id: string; isManager: boolean },
  nowMs: number = Date.now()
): boolean {
  if (row.voided_at) return false;
  if (actor.isManager) return true;
  if (!actor.id || row.operator_id !== actor.id) return false;
  const made = storedMs(row.created_at);
  return Number.isFinite(made) && nowMs - made <= UNDO_WINDOW_MS;
}

// ── D1 (server only) ───────────────────────────────────────────────────────────────────────────

// The newest molding block with this number on a non-deleted sheet, last 30 days.
export async function findMoldingBlock(DB: D1Database, blockNo: string): Promise<FoundBlock | null> {
  return DB.prepare(
    `SELECT b.id, s.block_type
       FROM production_molding_blocks b
       JOIN production_molding_sessions s ON s.id = b.session_id AND s.deleted_at IS NULL
      WHERE b.block_no = ? AND b.created_at >= ?
      ORDER BY b.created_at DESC LIMIT 1`
  ).bind(blockNo, blockNoCutoff()).first<FoundBlock>();
}

// The deduction (not undone) already made against this molding block, if any.
export async function activeUse(DB: D1Database, moldingBlockId: string): Promise<ActiveUse | null> {
  return DB.prepare(
    `SELECT created_at, operator_name FROM block_deductions
      WHERE molding_block_id = ? AND voided_at IS NULL
      ORDER BY created_at DESC LIMIT 1`
  ).bind(moldingBlockId).first<ActiveUse>();
}

export interface MatchResult {
  status: MatchStatus;
  found: FoundBlock | null;
  use: ActiveUse | null;
}

export async function matchBlock(DB: D1Database, blockNo: string, picked: string): Promise<MatchResult> {
  const found = await findMoldingBlock(DB, blockNo);
  const use = found ? await activeUse(DB, found.id) : null;
  return { status: matchStatus(found, picked, use), found, use };
}

// Active block types (production_options kind=block_type), in their sort order.
export async function activeBlockTypes(DB: D1Database): Promise<string[]> {
  const rows = await DB.prepare(
    `SELECT value FROM production_options WHERE kind = 'block_type' AND active = 1 ORDER BY sort_order, value`
  ).all<{ value: string }>();
  return (rows.results ?? []).map((r) => r.value);
}

// Manage capability for undo at any time.
export function canManageCutting(headers: { get(name: string): string | null }): boolean {
  return headers.get("X-User-Can-Manage-Cutting") === "1" || headers.get("X-User-Is-Admin") === "1";
}
