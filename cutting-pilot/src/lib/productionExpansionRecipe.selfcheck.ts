// src/lib/productionExpansionRecipe.selfcheck.ts — guarded dev self-check; not in the build path.
import {
  deviatesFromSetting, formatSetting, low, parseExpansionRecipe, siloAge, validateExpansionRecipe,
} from "./productionExpansionRecipe";

interface CheckResult { name: string; pass: boolean; detail?: string }

const BASE = {
  home: { tube_feeding: 10, dosing: 60, heating: 45, packing: 10, decompression: 5, open: 40, cleaning: 5 },
  time: {
    dosing: 60, heating: [49, 52], purging: 5, endoscopic_dissection: 1, feed_cylinder: 12, decompression: 5,
    penetrate_two: 0, endoscopic_dissection_delay: 3, penetrate_a: 5, closing_delay: [40, 60], feed_cleaning: 1,
    level_delay: 0, dwell: [12, 15], delay_blowing: 5, feed_sweeping_delay: 5,
  },
  process: { send: "first_foam", exhaust: ["main"], heating_control: "time" },
  weighing: { batch_kg: 28, ingredients_kg: 0, gap_kg: 0.1 },
  pressure_mpa: { from: 0.015, to: 0.03 }, target_g: 36, aging_min_h: { rc: 3, v: 24 }, pentane_pct: 6, bead_size: "B",
};

export function runExpansionRecipeSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const eq = (name: string, got: unknown, want: unknown) =>
    results.push({ name, pass: JSON.stringify(got) === JSON.stringify(want), detail: `${JSON.stringify(got)} vs ${JSON.stringify(want)}` });
  const field = (patch: object) => { const r = validateExpansionRecipe({ ...BASE, ...patch }); return r.ok ? "ok" : r.field; };

  eq("full recipe valid", field({}), "ok");
  eq("round trip", parseExpansionRecipe(JSON.stringify(BASE))?.time.heating, [49, 52]);
  const r = validateExpansionRecipe(BASE);
  eq("home and time kept apart", r.ok && [r.value.home.heating, low(r.value.time.heating)], [45, 49]);
  eq("heating required", field({ time: { ...BASE.time, heating: null } }), "time.heating");
  eq("blank home value allowed", field({ home: { ...BASE.home, packing: null } }), "ok");
  eq("reversed range refused", field({ time: { ...BASE.time, dwell: [15, 12] } }), "time.dwell");
  eq("pressure typed as 10–25 refused", field({ pressure_mpa: { from: 10, to: 25 } }), "pressure_mpa");
  eq("no exhaust refused", field({ process: { ...BASE.process, exhaust: [] } }), "process.exhaust");
  eq("blank target stays blank", (() => { const x = validateExpansionRecipe({ ...BASE, target_g: null }); return x.ok ? x.value.target_g : "bad"; })(), null);
  eq("batch required", field({ weighing: { batch_kg: 0 } }), "weighing.batch_kg");
  eq("bad JSON", parseExpansionRecipe("{"), null);

  eq("inside range ok", deviatesFromSetting("50", [49, 52]), false);
  eq("outside range", deviatesFromSetting(53, [49, 52]), true);
  eq("single value", deviatesFromSetting(64, 65), true);
  eq("blank never deviates", deviatesFromSetting("", 65), false);
  eq("format", [formatSetting([49, 52]), formatSetting(0), formatSetting(null)], ["49–52", "0", "—"]);

  const H = 3_600_000, t0 = 1_000 * H;
  const age = (h: number, full = 10) => siloAge({ state: "full", fill_started_ms: t0, full_ms: t0 + full * H }, { rc: 3, v: 24 }, t0 + h * H);
  eq("72 h exactly is not over", age(72).level, "warn");
  eq("past 72 h is over", age(72.1).level, "over");
  eq("59 h ok", age(59).level, "ok");
  eq("max runs from fill start, min from full", [age(20).over_at, age(20).rc_ready_at, age(20).v_ready_at], [t0 + 72 * H, t0 + 13 * H, t0 + 34 * H]);
  eq("filling silo has no ready time", siloAge({ state: "filling", fill_started_ms: t0, full_ms: null }, { rc: 3, v: 24 }, t0 + H).rc_ready_at, null);
  eq("empty silo", siloAge({ state: "empty", fill_started_ms: null, full_ms: null }, null, t0).oldest_h, null);
  return { pass: results.every((x) => x.pass), results };
}
