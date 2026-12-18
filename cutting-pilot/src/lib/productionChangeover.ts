// src/lib/productionChangeover.ts
// Changeover checklists (chk-01). When the line changes over, the first row saved after the change
// needs a ticked checklist; the server decides when, the client shows it. Three kinds:
//   expansion     — first batch on a sheet whose supplier / bead / density differs from the previous sheet
//   molding_type  — first block on a sheet whose block type differs from the previous sheet
//   molding_size  — any block whose size differs from the last block made in the mold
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

// ---- server-side lookups ------------------------------------------------------------------------

// Expansion: only the sheet's first batch, and only when the most recent other sheet started up to
// this one (not deleted) had a different supplier, bead type or density. No previous sheet → none.
export async function neededExpansionChecks(
  DB: D1Database,
  sheet: { id: string; created_at: string; bead_supplier: string | null; bead_type: string | null; density: number | null }
): Promise<NeededCheck[]> {
  const first = await DB.prepare(
    `SELECT 1 AS x FROM production_expansion_batches WHERE session_id = ? LIMIT 1`
  ).bind(sheet.id).first<{ x: number }>();
  if (first) return [];
  const prev = await DB.prepare(
    `SELECT bead_supplier, bead_type, density FROM production_expansion_sessions
      WHERE id <> ? AND deleted_at IS NULL AND created_at <= ?
      ORDER BY created_at DESC, id DESC LIMIT 1`
  ).bind(sheet.id, sheet.created_at).first<{ bead_supplier: string | null; bead_type: string | null; density: number | null }>();
  if (!prev) return [];
  const from = expansionKey(prev.bead_supplier, prev.bead_type, prev.density);
  const to = expansionKey(sheet.bead_supplier, sheet.bead_type, sheet.density);
  return from === to ? [] : [{ kind: "expansion", from, to }];
}

// Molding: the type check on the sheet's first block (previous sheet's type differs, both set), and
// the size check on any block whose size differs from the last block made on any non-deleted sheet.
export async function neededMoldingChecks(
  DB: D1Database,
  sheet: { id: string; created_at: string; block_type: string | null },
  blockSize: string | null | undefined
): Promise<NeededCheck[]> {
  const out: NeededCheck[] = [];
  const first = await DB.prepare(
    `SELECT 1 AS x FROM production_molding_blocks WHERE session_id = ? LIMIT 1`
  ).bind(sheet.id).first<{ x: number }>();
  if (!first && sheet.block_type) {
    const prev = await DB.prepare(
      `SELECT block_type FROM production_molding_sessions
        WHERE id <> ? AND deleted_at IS NULL AND created_at <= ?
        ORDER BY created_at DESC, id DESC LIMIT 1`
    ).bind(sheet.id, sheet.created_at).first<{ block_type: string | null }>();
    if (prev?.block_type && prev.block_type !== sheet.block_type) {
      out.push({ kind: "molding_type", from: prev.block_type, to: sheet.block_type });
    }
  }
  const size = typeof blockSize === "string" ? blockSize.trim() : "";
  if (size) {
    const last = await DB.prepare(
      `SELECT b.block_size FROM production_molding_blocks b
         JOIN production_molding_sessions s ON s.id = b.session_id AND s.deleted_at IS NULL
        ORDER BY b.created_at DESC, b.rowid DESC LIMIT 1`
    ).first<{ block_size: string | null }>();
    if (last?.block_size && sizeChanged(last.block_size, size)) {
      out.push({ kind: "molding_size", from: heightValue(last.block_size), to: heightValue(size) });
    }
  }
  return out;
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
