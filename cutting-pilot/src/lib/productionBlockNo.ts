// src/lib/productionBlockNo.ts
// inv-01: D1 side of Molding block numbering. A block number is unique across every molding sheet
// (soft-deleted sheets too: their blocks may already be labeled) within the last 30 days; the window
// keeps last year's `12/21-xx` from colliding. The pure rule lives in productionNumbering.ts.
import type { D1Database } from "@cloudflare/workers-types";
import { etClockLabel, etDateParts, nextBlockNo } from "./productionNumbering";
import { normalizeBlockId } from "./cutting/blockIds";

export const BLOCK_NO_WINDOW_DAYS = 30;

// `created_at` cutoff in the table's `YYYY-MM-DD HH:MM:SS` (UTC) format.
export function blockNoCutoff(d: Date = new Date()): string {
  return new Date(d.getTime() - BLOCK_NO_WINDOW_DAYS * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
}

// A typed number in `MM/DD-XX` shape is stored canonical (`12/21-7` → `12/21-07`) so the cutting
// deduction (inv-02) and the duplicate check find it; anything else is kept as typed.
export function canonicalBlockNo(raw: string): string {
  const t = raw.trim();
  return normalizeBlockId(t) ?? t;
}

// The next number for the ET date of `d`, from every sheet's blocks with that date's prefix.
export async function nextBlockNoFor(DB: D1Database, d: Date = new Date()): Promise<string> {
  const { mmdd } = etDateParts(d);
  const rows = await DB.prepare(
    `SELECT block_no FROM production_molding_blocks WHERE block_no LIKE ? AND created_at >= ?`
  ).bind(`${mmdd}-%`, blockNoCutoff(d)).all<{ block_no: string | null }>();
  return nextBlockNo((rows.results ?? []).map((r) => r.block_no), d);
}

export interface BlockNoOwner {
  id: string;
  block_type: string | null;
  mold_time: string | null;
  created_at: string;
}

// The block that already has this number (last 30 days, any sheet), other than `excludeId`.
export async function blockNoOwner(DB: D1Database, blockNo: string, excludeId = ""): Promise<BlockNoOwner | null> {
  return DB.prepare(
    `SELECT b.id, s.block_type, b.mold_time, b.created_at
       FROM production_molding_blocks b
       JOIN production_molding_sessions s ON s.id = b.session_id
      WHERE b.block_no = ? AND b.created_at >= ? AND b.id <> ?
      ORDER BY b.created_at DESC LIMIT 1`
  ).bind(blockNo, blockNoCutoff(), excludeId).first<BlockNoOwner>();
}

// SQL fragment + binds: "no other block has this number" — for the write's own WHERE, so two saves
// at the same moment can't both take it.
export function blockNoFreeGate(blockNo: string, excludeId = ""): { sql: string; binds: unknown[] } {
  return {
    sql: `NOT EXISTS (SELECT 1 FROM production_molding_blocks WHERE block_no = ? AND created_at >= ? AND id <> ?)`,
    binds: [blockNo, blockNoCutoff(), excludeId],
  };
}

// 409 body. `mold_time` is the label on the block (falls back to its save time in ET).
export function blockNoTakenBody(blockNo: string, owner: BlockNoOwner) {
  const time = owner.mold_time || etClockLabel(new Date(owner.created_at.replace(" ", "T") + "Z"));
  return {
    ok: false as const,
    error: "block_no_taken",
    detail: `Block ${blockNo} is already used (${owner.block_type ?? "?"}, ${time}).`,
    block_no: blockNo,
    block_type: owner.block_type,
    mold_time: time,
  };
}
