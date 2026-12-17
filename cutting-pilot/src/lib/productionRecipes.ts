// src/lib/productionRecipes.ts
// Production Log v2 Group C recipes (prod-c-01). Pure density helpers + recipe/snapshot lookups.
// Recipes prefill, never block: a sheet with no matching recipe gets recipe_id = NULL. Recipes are
// versioned and immutable — an edit inserts version N+1 and retires the prior one; sheets snapshot
// the recipe values at create, so later edits never rewrite history. No React, no DOM, and no
// server-only imports (types only) so the pure helpers are client-safe.
import type { D1Database } from "@cloudflare/workers-types";
import {
  deviatesFromSetting, formatSetting, low, validateExpansionRecipe, type Setting,
} from "./productionExpansionRecipe";

// The expansion sample bucket is 2 L, filled level (confirmed by Steve 2026-12-17). Also snapshotted
// onto each expansion sheet (bucket_volume_l) so a bucket change doesn't corrupt historical pcf.
export const BUCKET_VOLUME_L = 2;
export const G_PER_L_PER_PCF = 16.0185;

// Decimal rounding via exponent notation so 1.255 -> 1.26 (v * 100 would give 125.4999…).
const round = (v: number, dp: number) => Number(`${Math.round(Number(`${v}e${dp}`))}e-${dp}`);

const posOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// Finite density > 0, rounded to 2 dp; else null.
export function normDensity(v: unknown): number | null {
  const n = posOrNull(v);
  return n === null ? null : posOrNull(round(n, 2));
}

// pcf = bucket_g / (16.0185 × V_L), 3 dp. Null unless both inputs are finite and > 0.
export function pcfFromBucket(bucketG: number | null, volumeL: number | null): number | null {
  const g = posOrNull(bucketG);
  const v = posOrNull(volumeL);
  if (g === null || v === null) return null;
  return posOrNull(round(g / (G_PER_L_PER_PCF * v), 3));
}

export interface RecipeRow {
  id: string;
  recipe_key: string;
  version: number;
  kind: "expansion" | "molding";
  bead_supplier: string | null;
  bead_type: string | null;
  density: number | null;
  block_type: string | null;
  heating_time_s: number | null;
  rc_pct_open: number | null;
  rc_speed: number | null;
  virgin_pct_open: number | null;
  virgin_speed: number | null;
  expansion_json: string | null; // full ExpansionRecipe (rec-01); NULL on molding + older rows
  notes: string | null;
  active: number;
  created_by: string | null;
  created_at: string;
  retired_by: string | null;
  retired_at: string | null;
}

// Active expansion recipe on an exact supplier + bead type + density (normalized) match.
export async function resolveExpansionRecipe(
  DB: D1Database,
  supplier: string | null | undefined,
  beadType: string | null | undefined,
  density: unknown
): Promise<RecipeRow | null> {
  const d = normDensity(density);
  if (!supplier || !beadType || d === null) return null;
  return DB.prepare(
    `SELECT * FROM production_recipes
      WHERE kind = 'expansion' AND active = 1 AND bead_supplier = ? AND bead_type = ? AND density = ?`
  ).bind(supplier, beadType, d).first<RecipeRow>();
}

// Active molding recipe for a block type.
export async function resolveMoldingRecipe(
  DB: D1Database,
  blockType: string | null | undefined
): Promise<RecipeRow | null> {
  if (!blockType) return null;
  return DB.prepare(
    `SELECT * FROM production_recipes WHERE kind = 'molding' AND active = 1 AND block_type = ?`
  ).bind(blockType).first<RecipeRow>();
}

export interface BlockBeadSnapshot {
  bead_supplier: string | null;
  bead_type: string | null;
  density: number | null;
  silo_full_at: string | null;
}

// Bead snapshot for a block, derived from HISTORY (not the silo's current state, which may hold a
// different lot by now). Used only for manager silo/lot corrections on an existing block. Any field
// not found is null — never keep a stale value.
export async function deriveBlockBeadSnapshot(
  DB: D1Database,
  siloNo: number | null,
  lotNo: string | null,
  atTs: string
): Promise<BlockBeadSnapshot> {
  const empty: BlockBeadSnapshot = { bead_supplier: null, bead_type: null, density: null, silo_full_at: null };
  if (siloNo === null || !lotNo) return empty;
  const bead = await DB.prepare(
    `SELECT s.bead_supplier, s.bead_type, s.density
       FROM production_expansion_batches b
       JOIN production_expansion_sessions s ON s.id = b.session_id AND s.deleted_at IS NULL
      WHERE b.silo = ? AND b.lot_no = ? AND b.created_at <= ?
      ORDER BY b.created_at DESC LIMIT 1`
  ).bind(siloNo, lotNo, atTs).first<{ bead_supplier: string | null; bead_type: string | null; density: number | null }>();
  const full = await DB.prepare(
    `SELECT created_at FROM production_silo_events
      WHERE silo_no = ? AND lot_no = ? AND to_state = 'full' AND created_at <= ?
      ORDER BY created_at DESC LIMIT 1`
  ).bind(siloNo, lotNo, atTs).first<{ created_at: string }>();
  return {
    bead_supplier: bead?.bead_supplier ?? null,
    bead_type: bead?.bead_type ?? null,
    density: bead?.density ?? null,
    silo_full_at: full?.created_at ?? null,
  };
}

export interface RecipeValues {
  heating_time_s: number | null;
  rc_pct_open: number | null;
  rc_speed: number | null;
  virgin_pct_open: number | null;
  virgin_speed: number | null;
  expansion_json: string | null;
}

// Server-side value validation shared by recipe create (POST) and new-version (PUT). Expansion:
// p.expansion is the full recipe (validateExpansionRecipe); heating_time_s is kept filled with the
// Time-page heating (low end of a range) for History, Report and the TV; molding fields stored
// NULL. Molding: all four setpoints finite >= 0, the two % fields <= 100, expansion fields NULL.
export function validateRecipeValues(
  kind: "expansion" | "molding",
  p: Record<string, unknown>
): { ok: true; values: RecipeValues } | { ok: false; error: "invalid_param"; detail: string } {
  const num = (v: unknown) => (v === undefined || v === null || v === "" ? NaN : Number(v));
  if (kind === "expansion") {
    const r = validateExpansionRecipe(p.expansion);
    if (!r.ok) return { ok: false, error: "invalid_param", detail: r.field };
    return {
      ok: true,
      values: {
        heating_time_s: low(r.value.time.heating),
        rc_pct_open: null, rc_speed: null, virgin_pct_open: null, virgin_speed: null,
        expansion_json: JSON.stringify(r.value),
      },
    };
  }
  const out: Record<string, number> = {};
  for (const f of ["rc_pct_open", "rc_speed", "virgin_pct_open", "virgin_speed"] as const) {
    const n = num(p[f]);
    if (!(Number.isFinite(n) && n >= 0) || (f.endsWith("_pct_open") && n > 100)) {
      return { ok: false, error: "invalid_param", detail: f };
    }
    out[f] = n;
  }
  return {
    ok: true,
    values: {
      heating_time_s: null,
      rc_pct_open: out.rc_pct_open, rc_speed: out.rc_speed,
      virgin_pct_open: out.virgin_pct_open, virgin_speed: out.virgin_speed,
      expansion_json: null,
    },
  };
}

// prod-c-02: row field -> session recipe-snapshot column, per board (deviation markers).
export const MOLDING_RECIPE_FIELDS = {
  rc_pct_open: "recipe_rc_pct_open",
  rc_speed: "recipe_rc_speed",
  virgin_pct_open: "recipe_virgin_pct_open",
  virgin_speed: "recipe_virgin_speed",
} as const;

/**
 * True only when both are finite numbers and differ. Null/undefined on either side → false.
 * Numeric strings are coerced with Number() first ("45" vs 45 → no deviation); blank strings
 * count as missing. Exact inequality — no tolerance band (Steve's call).
 */
export function isRecipeDeviation(value: unknown, recipeValue: unknown): boolean {
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? NaN : Number(v));
  const a = n(value);
  const b = n(recipeValue);
  return Number.isFinite(a) && Number.isFinite(b) && a !== b;
}

// rec-01: expansion heating against the sheet's snapshot. Returns the recipe value to show in the
// badge, or null when there is no deviation. Any value inside a range is fine; sheets from before
// rec-01 (no snapshot setting) keep the exact check against recipe_heating_time_s.
export function heatingDeviation(
  value: unknown,
  setting: Setting | undefined,
  recipeHeatingS: number | null | undefined
): string | null {
  if (setting !== null && setting !== undefined) {
    return deviatesFromSetting(value, setting) ? formatSetting(setting) : null;
  }
  return isRecipeDeviation(value, recipeHeatingS) ? String(recipeHeatingS) : null;
}
