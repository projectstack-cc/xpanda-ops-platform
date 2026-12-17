// Full expansion recipe form state (rec-02): flat strings keyed by the recipe's own field path
// ("time.heating"), the same path validateExpansionRecipe and the API report in `detail`. A range
// keeps its second number under "<path>.to" and its toggle under "<path>.range". Pure.
import {
  EXHAUST, HOME_KEYS, TIME_DEFAULTS, TIME_KEYS,
  type ExpansionRecipe, type Setting,
} from "@/lib/productionExpansionRecipe";

export type RecipeForm = Record<string, string>;

const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
const has = (v: string | undefined): v is string => v !== undefined && v.trim() !== "";
// Blank → null (blank on the sheet), never 0.
const optional = (v: string | undefined) => (has(v) ? Number(v) : null);
// Blank → NaN, so the shared validator reports the field instead of filling in its default.
const required = (v: string | undefined) => (has(v) ? Number(v) : NaN);

function putSetting(f: RecipeForm, path: string, s: Setting) {
  f[path] = str(Array.isArray(s) ? s[0] : s);
  if (Array.isArray(s)) {
    f[`${path}.to`] = str(s[1]);
    f[`${path}.range`] = "1";
  }
}

// stored = null: a new recipe, or one saved before the full recipe existed (then only its heating
// time is known). Home values are never filled from the Time page.
export function toRecipeForm(stored: ExpansionRecipe | null, heatingTimeS: number | null): RecipeForm {
  const f: RecipeForm = {};
  if (!stored) {
    for (const k of TIME_KEYS) putSetting(f, `time.${k}`, TIME_DEFAULTS[k] ?? null);
    return {
      ...f,
      "time.heating": str(heatingTimeS),
      "process.send": "first_foam",
      "process.exhaust.main": "1",
      "process.heating_control": "time",
      "weighing.ingredients_kg": "0",
      "weighing.gap_kg": "0.1",
    };
  }
  for (const k of HOME_KEYS) putSetting(f, `home.${k}`, stored.home[k]);
  for (const k of TIME_KEYS) putSetting(f, `time.${k}`, stored.time[k]);
  for (const e of stored.process.exhaust) f[`process.exhaust.${e}`] = "1";
  return {
    ...f,
    "process.send": stored.process.send,
    "process.heating_control": stored.process.heating_control,
    "weighing.batch_kg": str(stored.weighing.batch_kg),
    "weighing.ingredients_kg": str(stored.weighing.ingredients_kg),
    "weighing.gap_kg": str(stored.weighing.gap_kg),
    pressure_mpa: str(stored.pressure_mpa?.from),
    "pressure_mpa.to": str(stored.pressure_mpa?.to),
    target_g: str(stored.target_g),
    "aging_min_h.rc": str(stored.aging_min_h.rc),
    "aging_min_h.v": str(stored.aging_min_h.v),
    pentane_pct: str(stored.pentane_pct),
    bead_size: stored.bead_size ?? "",
  };
}

// Unvalidated: run the result through validateExpansionRecipe.
export function fromRecipeForm(f: RecipeForm): unknown {
  const setting = (path: string) =>
    f[`${path}.range`] ? [required(f[path]), required(f[`${path}.to`])] : optional(f[path]);
  return {
    home: Object.fromEntries(HOME_KEYS.map((k) => [k, setting(`home.${k}`)])),
    time: Object.fromEntries(TIME_KEYS.map((k) => [k, setting(`time.${k}`)])),
    process: {
      send: f["process.send"],
      exhaust: EXHAUST.filter((e) => f[`process.exhaust.${e}`]),
      heating_control: f["process.heating_control"],
    },
    weighing: {
      batch_kg: required(f["weighing.batch_kg"]),
      ingredients_kg: required(f["weighing.ingredients_kg"]),
      gap_kg: required(f["weighing.gap_kg"]),
    },
    pressure_mpa:
      has(f.pressure_mpa) || has(f["pressure_mpa.to"])
        ? { from: required(f.pressure_mpa), to: required(f["pressure_mpa.to"]) }
        : null,
    target_g: optional(f.target_g),
    aging_min_h: { rc: optional(f["aging_min_h.rc"]), v: optional(f["aging_min_h.v"]) },
    pentane_pct: optional(f.pentane_pct),
    bead_size: f.bead_size ?? null,
  };
}
