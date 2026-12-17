// src/lib/productionExpansionRecipe.ts
// Full expansion recipe, as written on the plant's paper Recipe Guide. Stored as JSON in
// production_recipes.expansion_json (versioned with the row) and snapshotted onto each sheet in
// production_expansion_sessions.recipe_expansion_json. Pure: no React, no DOM, no server imports.
//
// The Home page and Time page of the machine are stored SEPARATELY on purpose. They can disagree
// (Steve, 2026-12-17): never derive one from the other.

export type Setting = number | [number, number] | null; // [min, max] = a range on the sheet

export const HOME_KEYS = ["tube_feeding", "dosing", "heating", "packing", "decompression", "open", "cleaning"] as const;
export const TIME_KEYS = [
  "dosing", "heating", "purging", "endoscopic_dissection",
  "feed_cylinder", "decompression", "penetrate_two", "endoscopic_dissection_delay",
  "penetrate_a", "closing_delay", "feed_cleaning", "level_delay",
  "dwell", "delay_blowing", "feed_sweeping_delay",
] as const;
export type HomeKey = (typeof HOME_KEYS)[number];
export type TimeKey = (typeof TIME_KEYS)[number];

export const EXHAUST = ["main", "aux1", "aux2"] as const;
export const SEND = ["first_foam", "secondary_foam"] as const;
export const HEATING_CONTROL = ["time", "gauge", "level"] as const;

export interface ExpansionRecipe {
  home: Record<HomeKey, Setting>;
  time: Record<TimeKey, Setting>;
  process: {
    send: (typeof SEND)[number];
    exhaust: (typeof EXHAUST)[number][];
    heating_control: (typeof HEATING_CONTROL)[number];
  };
  weighing: { batch_kg: number; ingredients_kg: number; gap_kg: number };
  pressure_mpa: { from: number; to: number } | null;
  target_g: number | null;            // NET bead in the sample bucket. Never calculated.
  aging_min_h: { rc: number | null; v: number | null };
  pentane_pct: number | null;
  bead_size: string | null;
}

// Identical on every sheet in use: prefilled on a new recipe, still editable.
export const TIME_DEFAULTS: Partial<Record<TimeKey, number>> = {
  purging: 5, endoscopic_dissection: 1, decompression: 5, penetrate_two: 0,
  endoscopic_dissection_delay: 3, penetrate_a: 5, feed_cleaning: 1, level_delay: 0,
  delay_blowing: 5, feed_sweeping_delay: 5,
};

const num = (v: unknown, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null;

function setting(v: unknown): Setting | undefined {
  if (v === null) return null;
  if (Array.isArray(v)) {
    const a = num(v[0], 600), b = num(v[1], 600);
    return v.length === 2 && a !== null && b !== null && a < b ? [a, b] : undefined;
  }
  return num(v, 600) ?? undefined;
}

export type RecipeCheck = { ok: true; value: ExpansionRecipe } | { ok: false; field: string };

// Returns a clean object (unknown keys dropped) or the first bad field. Time-page heating is
// required and above 0; other settings may be null (blank on the sheet).
export function validateExpansionRecipe(input: unknown): RecipeCheck {
  const p = (input && typeof input === "object" ? input : {}) as Record<string, any>;
  const bad = (field: string): RecipeCheck => ({ ok: false, field });

  const home = {} as Record<HomeKey, Setting>;
  for (const k of HOME_KEYS) {
    const s = setting(p.home?.[k] ?? null);
    if (s === undefined) return bad(`home.${k}`);
    home[k] = s;
  }
  const time = {} as Record<TimeKey, Setting>;
  for (const k of TIME_KEYS) {
    const s = setting(p.time?.[k] ?? null);
    if (s === undefined) return bad(`time.${k}`);
    time[k] = s;
  }
  const heat = low(time.heating);
  if (heat === null || heat <= 0) return bad("time.heating");

  if (!SEND.includes(p.process?.send)) return bad("process.send");
  if (!HEATING_CONTROL.includes(p.process?.heating_control)) return bad("process.heating_control");
  const ex = p.process?.exhaust;
  if (!Array.isArray(ex) || !ex.length || ex.some((e) => !EXHAUST.includes(e))) return bad("process.exhaust");

  const batch = num(p.weighing?.batch_kg, 200);
  if (batch === null || batch <= 0) return bad("weighing.batch_kg");
  const ingredients = num(p.weighing?.ingredients_kg ?? 0, 200);
  if (ingredients === null) return bad("weighing.ingredients_kg");
  const gap = num(p.weighing?.gap_kg ?? 0.1, 10);
  if (gap === null) return bad("weighing.gap_kg");

  // MPa. The gauge range in use is 0.010–0.055, so "10–25" typed as whole numbers is refused.
  let pressure: ExpansionRecipe["pressure_mpa"] = null;
  if (p.pressure_mpa) {
    const from = num(p.pressure_mpa.from, 0.5), to = num(p.pressure_mpa.to, 0.5);
    if (from === null || to === null || from >= to) return bad("pressure_mpa");
    pressure = { from, to };
  }
  const opt = (v: unknown, max: number, field: string): number | null | string => {
    if (v === null || v === undefined) return null;
    const n = num(v, max);
    return n === null || n <= 0 ? field : n;
  };
  const target = opt(p.target_g, 500, "target_g");
  const rc = opt(p.aging_min_h?.rc, 72, "aging_min_h.rc");
  const v = opt(p.aging_min_h?.v, 72, "aging_min_h.v");
  const pentane = opt(p.pentane_pct, 15, "pentane_pct");
  for (const x of [target, rc, v, pentane]) if (typeof x === "string") return bad(x);

  return {
    ok: true,
    value: {
      home, time,
      process: { send: p.process.send, exhaust: EXHAUST.filter((e) => ex.includes(e)), heating_control: p.process.heating_control },
      weighing: { batch_kg: batch, ingredients_kg: ingredients, gap_kg: gap },
      pressure_mpa: pressure,
      target_g: target as number | null,
      aging_min_h: { rc: rc as number | null, v: v as number | null },
      pentane_pct: pentane as number | null,
      bead_size: typeof p.bead_size === "string" && p.bead_size.trim() ? p.bead_size.trim().slice(0, 40) : null,
    },
  };
}

export function parseExpansionRecipe(json: string | null | undefined): ExpansionRecipe | null {
  if (!json) return null;
  try {
    const r = validateExpansionRecipe(JSON.parse(json));
    return r.ok ? r.value : null;
  } catch {
    return null;
  }
}

export function low(s: Setting): number | null {
  return Array.isArray(s) ? s[0] : s;
}

export function formatSetting(s: Setting): string {
  return s === null ? "—" : Array.isArray(s) ? `${s[0]}–${s[1]}` : String(s);
}

// A logged value against the recipe: inside a range is fine, a single number must match exactly.
export function deviatesFromSetting(value: unknown, s: Setting): boolean {
  const n = value === null || value === undefined || value === "" ? NaN : Number(value);
  if (!Number.isFinite(n) || s === null) return false;
  return Array.isArray(s) ? n < s[0] || n > s[1] : n !== s;
}

// Aging. 72 h maximum for every bead (Steve, 2026-12-17). A silo fills over time, so its oldest
// bead dates from fill_started_at and its youngest from full_at: the maximum runs from the first,
// the RC / V minimums from the second.
export const MAX_BEAD_AGE_H = 72;
export const AGE_WARN_H = 60;
const H = 3_600_000;

export interface SiloAge {
  oldest_h: number | null;
  level: "ok" | "warn" | "over";
  over_at: number | null;             // epoch ms
  rc_ready_at: number | null;         // null = not full yet, or no minimum on the recipe
  v_ready_at: number | null;
}

export function siloAge(
  s: { state: string; fill_started_ms: number | null; full_ms: number | null },
  min: { rc: number | null; v: number | null } | null,
  nowMs: number
): SiloAge {
  const none: SiloAge = { oldest_h: null, level: "ok", over_at: null, rc_ready_at: null, v_ready_at: null };
  if (s.state === "empty") return none;
  const start = s.fill_started_ms ?? s.full_ms;
  const ready = (h: number | null | undefined) => (s.full_ms !== null && h ? s.full_ms + h * H : null);
  const oldest = start === null ? null : Math.max(0, (nowMs - start) / H);
  return {
    oldest_h: oldest,
    level: oldest === null ? "ok" : oldest > MAX_BEAD_AGE_H ? "over" : oldest >= AGE_WARN_H ? "warn" : "ok",
    over_at: start === null ? null : start + MAX_BEAD_AGE_H * H,
    rc_ready_at: ready(min?.rc),
    v_ready_at: ready(min?.v),
  };
}
