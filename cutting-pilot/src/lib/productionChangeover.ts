// src/lib/productionChangeover.ts
// Changeover checklists (chk-01). When the line changes over, the first row saved after the change
// needs a ticked checklist; the server decides when, the client shows it. Three kinds:
//   expansion     — first batch on a sheet whose supplier / bead / density differs from the sheet of the
//                   last batch made (on any other non-deleted expansion sheet)
//   molding_type  — first block on a sheet whose block type differs from the sheet of the last block made
//                   in the mold (on any other non-deleted molding sheet)
//   molding_size  — any block whose size differs from the last block made in the mold
// chk-02: "previous" is the last row actually made, never the last sheet opened, so an empty sheet can't
// hide a change (or invent one).
// The mold is always 199" × 50"; the last number of a size is the mold height, the one that moves.
// Pure helpers are client-safe; the DB lookups and inserts are server-only.

import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { normDensity } from "./productionRecipes";

export type ChangeoverKind = "expansion" | "molding_type" | "molding_size";
export type ChangeoverSessionKind = "expansion" | "molding";

// Item keys per kind, in display order. `mold_height` is shared: when type and size change on the
// same block the item shows once ("48 → 58 in").
export const CHANGEOVER_ITEMS: Record<ChangeoverKind, readonly string[]> = {
  expansion: ["recipe", "new_silo"],
  molding_type: ["silo", "mold_height", "recipe"],
  molding_size: ["mold_height"],
};

export interface NeededCheck {
  kind: ChangeoverKind;
  from: string;
  to: string;
}

// A saved check as the sheet GET routes return it.
export interface ChangeoverCheck {
  id: string;
  kind: ChangeoverKind;
  session_kind: ChangeoverSessionKind;
  session_id: string;
  row_id: string | null;
  from_value: string | null;
  to_value: string;
  items_json: string;
  checked_by: string;
  checked_by_name: string | null;
  checked_at: string;
}

// The 409 body the POST routes answer when a checklist is needed and the items aren't complete.
export interface ChangeoverRequired {
  ok: false;
  error: "changeover_required";
  kinds: ChangeoverKind[];
  from: Partial<Record<ChangeoverKind, string>>;
  to: Partial<Record<ChangeoverKind, string>>;
  items: string[];
}

// Mold height from a block size: the last number ("199x50x58" → 58). Null when blank or no number.
export function moldHeight(size: string | null | undefined): number | null {
  if (typeof size !== "string") return null;
  const nums = size.match(/\d+(?:\.\d+)?/g);
  if (!nums) return null;
  const n = Number(nums[nums.length - 1]);
  return Number.isFinite(n) ? n : null;
}

// chk-03: a new block size as the mold takes it. The mold is always 199" × 50", so a size is a height
// ("58") or a full size whose first two numbers are 199 and 50 ("199x50x58", "199 x 50 x 58",
// "199X50X58 in"). The height must be positive with at most 2 decimals. Returns "199x50x<height>",
// or null when the input is anything else.
export const MOLD_LENGTH = 199;
export const MOLD_WIDTH = 50;
export function parseBlockSize(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim().replace(/\s*(?:in|inch|inches|")\.?$/i, "").trim();
  const NUM = "(\\d+(?:\\.\\d+)?)";
  let height: string;
  const one = s.match(new RegExp(`^${NUM}$`));
  const three = s.match(new RegExp(`^${NUM}\\s*[x×]\\s*${NUM}\\s*[x×]\\s*${NUM}$`, "i"));
  if (one) height = one[1];
  else if (three && Number(three[1]) === MOLD_LENGTH && Number(three[2]) === MOLD_WIDTH) height = three[3];
  else return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(height)) return null;
  const h = Number(height);
  if (!Number.isFinite(h) || h <= 0) return null;
  return `${MOLD_LENGTH}x${MOLD_WIDTH}x${h}`;
}

// Whether two sizes are a change for the mold. Blank on either side is never a change. Heights are
// compared when both parse, the text otherwise.
export function sizeChanged(prev: string | null | undefined, next: string | null | undefined): boolean {
  const a = typeof prev === "string" ? prev.trim() : "";
  const b = typeof next === "string" ? next.trim() : "";
  if (!a || !b) return false;
  const ha = moldHeight(a);
  const hb = moldHeight(b);
  return ha !== null && hb !== null ? ha !== hb : a !== b;
}

// What a size is recorded as: the height, or the size text when it has no number.
export function heightValue(size: string): string {
  const h = moldHeight(size);
  return h === null ? size.trim() : String(h);
}

// Supplier | bead type | density (normalised), the value an expansion check records.
export function expansionKey(supplier: string | null, beadType: string | null, density: unknown): string {
  const d = normDensity(density);
  return `${supplier ?? ""}|${beadType ?? ""}|${d === null ? "" : d}`;
}

export function formatDensity(d: unknown): string {
  const n = normDensity(d);
  if (n === null) return "—";
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}

// "BF295 1.0" (with the supplier first when `withSupplier`).
export function expansionLabel(key: string | null | undefined, withSupplier = false): string {
  const [supplier = "", type = "", density = ""] = (key ?? "").split("|");
  const parts = [withSupplier ? supplier : "", type, formatDensity(density)].filter((p) => p && p.trim());
  return parts.join(" ") || "—";
}

// "BF295 1.0 → BF295 1.25"; the supplier is shown only when it changed.
export function expansionChange(from: string | null | undefined, to: string | null | undefined): string {
  const sf = (from ?? "").split("|")[0];
  const st = (to ?? "").split("|")[0];
  const withSupplier = sf !== st;
  return `${expansionLabel(from, withSupplier)} → ${expansionLabel(to, withSupplier)}`;
}

// Every item needed for these kinds, each key once, in display order.
export function requiredItems(kinds: readonly ChangeoverKind[]): string[] {
  const out: string[] = [];
  for (const k of kinds) for (const item of CHANGEOVER_ITEMS[k]) if (!out.includes(item)) out.push(item);
  return out;
}

// The client's `changeover.items` must be exactly the required keys: no missing, extra or repeated key.
export function itemsComplete(required: readonly string[], sent: unknown): boolean {
  if (!Array.isArray(sent) || sent.length !== required.length) return false;
  if (!sent.every((s) => typeof s === "string")) return false;
  const set = new Set(sent as string[]);
  return set.size === required.length && required.every((r) => set.has(r));
}

export function changeoverRequired(checks: NeededCheck[]): ChangeoverRequired {
  const from: Partial<Record<ChangeoverKind, string>> = {};
  const to: Partial<Record<ChangeoverKind, string>> = {};
  for (const c of checks) {
    from[c.kind] = c.from;
    to[c.kind] = c.to;
  }
  return {
    ok: false, error: "changeover_required",
    kinds: checks.map((c) => c.kind), from, to, items: requiredItems(checks.map((c) => c.kind)),
  };
}

// Pure decisions (chk-02), shared by the lookups below and the self-check.
// Expansion: `lastKey` is the expansionKey of the sheet holding the last batch made on another sheet.
export function expansionDecision(p: { sheetHasBatches: boolean; lastKey: string | null; sheetKey: string }): NeededCheck[] {
  if (p.sheetHasBatches || p.lastKey === null || p.lastKey === p.sheetKey) return [];
  return [{ kind: "expansion", from: p.lastKey, to: p.sheetKey }];
}

// Molding: `last` is the last block made in the mold (any non-deleted sheet) with its sheet's type. On a
// sheet's first block that block is necessarily on another sheet, so the type compares with it; the size
// compares with it on every block.
export function moldingDecision(p: {
  sheetHasBlocks: boolean;
  sheetType: string | null;
  last: { block_type: string | null; block_size: string | null } | null;
  size: string | null | undefined;
}): NeededCheck[] {
  const out: NeededCheck[] = [];
  if (!p.sheetHasBlocks && p.sheetType && p.last?.block_type && p.last.block_type !== p.sheetType) {
    out.push({ kind: "molding_type", from: p.last.block_type, to: p.sheetType });
  }
  const size = typeof p.size === "string" ? p.size.trim() : "";
  if (size && p.last?.block_size && sizeChanged(p.last.block_size, size)) {
    out.push({ kind: "molding_size", from: heightValue(p.last.block_size), to: heightValue(size) });
  }
  return out;
}

// ---- server-side lookups ------------------------------------------------------------------------

// Expansion: only the sheet's first batch, compared with the sheet of the last batch made on any other
// non-deleted expansion sheet. No earlier batch → none.
export async function neededExpansionChecks(
  DB: D1Database,
  sheet: { id: string; bead_supplier: string | null; bead_type: string | null; density: number | null }
): Promise<NeededCheck[]> {
  const first = await DB.prepare(
    `SELECT 1 AS x FROM production_expansion_batches WHERE session_id = ? LIMIT 1`
  ).bind(sheet.id).first<{ x: number }>();
  if (first) return [];
  const last = await DB.prepare(
    `SELECT s.bead_supplier, s.bead_type, s.density FROM production_expansion_batches b
       JOIN production_expansion_sessions s ON s.id = b.session_id AND s.deleted_at IS NULL
      WHERE b.session_id <> ?
      ORDER BY b.created_at DESC, b.rowid DESC LIMIT 1`
  ).bind(sheet.id).first<{ bead_supplier: string | null; bead_type: string | null; density: number | null }>();
  return expansionDecision({
    sheetHasBatches: false,
    lastKey: last ? expansionKey(last.bead_supplier, last.bead_type, last.density) : null,
    sheetKey: expansionKey(sheet.bead_supplier, sheet.bead_type, sheet.density),
  });
}

// Molding: one lookup — the last block made in the mold (any non-deleted sheet) and its sheet's type —
// used for both checks.
export async function neededMoldingChecks(
  DB: D1Database,
  sheet: { id: string; block_type: string | null },
  blockSize: string | null | undefined
): Promise<NeededCheck[]> {
  const first = await DB.prepare(
    `SELECT 1 AS x FROM production_molding_blocks WHERE session_id = ? LIMIT 1`
  ).bind(sheet.id).first<{ x: number }>();
  const last = await DB.prepare(
    `SELECT b.block_size, s.block_type FROM production_molding_blocks b
       JOIN production_molding_sessions s ON s.id = b.session_id AND s.deleted_at IS NULL
      ORDER BY b.created_at DESC, b.rowid DESC LIMIT 1`
  ).first<{ block_size: string | null; block_type: string | null }>();
  return moldingDecision({ sheetHasBlocks: !!first, sheetType: sheet.block_type, last: last ?? null, size: blockSize });
}

const ROW_TABLE: Record<ChangeoverSessionKind, string> = {
  expansion: "production_expansion_batches",
  molding: "production_molding_blocks",
};

// One record per kind, each gated on the row insert so a failed row leaves no record. Append these
// after the row INSERT in the same DB.batch.
export function checkInserts(
  DB: D1Database,
  p: {
    checks: NeededCheck[];
    sessionKind: ChangeoverSessionKind;
    sessionId: string;
    rowId: string;
    userId: string;
    userName: string;
    ts: string;
  }
): D1PreparedStatement[] {
  return p.checks.map((c) =>
    DB.prepare(
      `INSERT INTO production_changeover_checks
         (id, kind, session_kind, session_id, row_id, from_value, to_value, items_json, checked_by, checked_by_name, checked_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM ${ROW_TABLE[p.sessionKind]} WHERE id = ?)`
    ).bind(
      crypto.randomUUID(), c.kind, p.sessionKind, p.sessionId, p.rowId, c.from, c.to,
      JSON.stringify(CHANGEOVER_ITEMS[c.kind]), p.userId, p.userName || p.userId, p.ts,
      p.rowId
    )
  );
}

export async function sheetChecks(
  DB: D1Database,
  sessionKind: ChangeoverSessionKind,
  sessionId: string
): Promise<ChangeoverCheck[]> {
  const res = await DB.prepare(
    `SELECT * FROM production_changeover_checks WHERE session_kind = ? AND session_id = ? ORDER BY checked_at ASC`
  ).bind(sessionKind, sessionId).all<ChangeoverCheck>();
  return res.results ?? [];
}
