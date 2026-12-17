// src/lib/productionRecipes.selfcheck.ts
// Guarded dev self-check for productionRecipes.ts pure helpers. Mirrors
// productionNumbering.selfcheck.ts's shape: a check()/results table, one exported
// run*SelfCheck() function. Not part of the production build path.
import { BUCKET_VOLUME_L, heatingDeviation, isRecipeDeviation, normDensity, pcfFromBucket, validateRecipeValues } from "./productionRecipes";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export function runProductionRecipesSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });

  check("pcfFromBucket(16.0185, 1) === 1", pcfFromBucket(16.0185, 1) === 1, String(pcfFromBucket(16.0185, 1)));
  check("28 g in the 2 L bucket === 0.874", pcfFromBucket(28, BUCKET_VOLUME_L) === 0.874, String(pcfFromBucket(28, BUCKET_VOLUME_L)));

  check('normDensity("1.255") === 1.26', normDensity("1.255") === 1.26, String(normDensity("1.255")));
  check("normDensity(0) === null", normDensity(0) === null);
  check("normDensity(-1) === null", normDensity(-1) === null);
  check('normDensity("") === null', normDensity("") === null);
  check("normDensity(NaN) === null", normDensity(NaN) === null);
  check("normDensity(1e-7) === null (no NaN leak)", normDensity(1e-7) === null);
  check("normDensity(0.001) === null (rounds to 0)", normDensity(0.001) === null);

  // Null propagation: either input null / non-positive -> null.
  check("pcfFromBucket(null, 1) === null", pcfFromBucket(null, 1) === null);
  check("pcfFromBucket(16, null) === null", pcfFromBucket(16, null) === null);
  check("pcfFromBucket(0, 1) === null", pcfFromBucket(0, 1) === null);
  check("pcfFromBucket(16, 0) === null", pcfFromBucket(16, 0) === null);

  // prod-c-02: deviation markers.
  check("isRecipeDeviation(45, 45) === false", isRecipeDeviation(45, 45) === false);
  check("isRecipeDeviation(45, 50) === true", isRecipeDeviation(45, 50) === true);
  check("isRecipeDeviation(null, 50) === false", isRecipeDeviation(null, 50) === false);
  check("isRecipeDeviation(45, null) === false", isRecipeDeviation(45, null) === false);
  check('isRecipeDeviation("45", 45) === false', isRecipeDeviation("45", 45) === false);

  // rec-01: heating against a snapshot range, with the exact fallback for older sheets.
  check("heating inside range → no badge", heatingDeviation(50, [49, 52], 49) === null);
  check("heating outside range → range shown", heatingDeviation(53, [49, 52], 49) === "49–52");
  check("no snapshot → exact check", heatingDeviation(50, null, 49) === "49" && heatingDeviation(49, undefined, 49) === null);
  const noExpansion = validateRecipeValues("expansion", { heating_time_s: 45 });
  check("expansion without the full recipe refused", !noExpansion.ok && noExpansion.detail === "time.heating");

  return { pass: results.every((r) => r.pass), results };
}
