// src/lib/logistics/truckSwap.selfcheck.ts
// ts-01: guarded dev self-check for truckSwap.ts's pure helpers — no D1.
// Run: npx tsx --tsconfig tsconfig.json src/lib/logistics/truckSwap.selfcheck.ts   (from cutting-pilot/)
import type { PackPlan, PackTrailer } from "@/lib/packEngine";
import {
  SWAP_BOL_FIELDS,
  buildBolSwap,
  moveZoneColumns,
  parseSwapRequest,
  swapTrailers,
  type SwapBolRow,
} from "./truckSwap";

const results: { name: string; pass: boolean; detail?: string }[] = [];
const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });
const eq = (name: string, got: unknown, want: unknown) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const throwsRange = (name: string, fn: () => unknown) => {
  try {
    fn();
    check(name, false, "did not throw");
  } catch (e) {
    check(name, e instanceof RangeError, String(e));
  }
};

// ── swapTrailers ─────────────────────────────────────────────────────────────────────────────
const T = (units: number): PackTrailer => ({
  type: "53' Dry Van",
  dims: { length: 636, width: 100, height: 110 } as PackTrailer["dims"],
  rows: [],
  usedLength: units,
  usedFloorArea: 0,
  usedWeight: units * 2,
  totalStacks: units / 10,
  totalUnits: units,
  mixedStacks: 0,
  widthUtilization: 0,
  heightUtilization: 0,
});
const plan: PackPlan = {
  trailers: [T(100), T(200), T(300), T(400)],
  balance: [],
  warnings: ["w1"],
  totalWeight: 2000,
  totalUnits: 1000,
  totalStacks: 100,
  mixedStacks: 0,
  consolidation: { applied: false, pureTrailers: 4, trailers: 4, topOffStacks: 0, shortenedStacks: 0, note: null },
};
const planBefore = JSON.stringify(plan);
const orig = plan.trailers.slice();
const sw = swapTrailers(plan, 0, 3);
check("swapTrailers 0↔3: [0] is old [3]", sw.trailers[0] === orig[3]);
check("swapTrailers 0↔3: [3] is old [0]", sw.trailers[3] === orig[0]);
check("swapTrailers: [1] same reference", sw.trailers[1] === orig[1]);
check("swapTrailers: [2] same reference", sw.trailers[2] === orig[2]);
check("swapTrailers: input not mutated", JSON.stringify(plan) === planBefore && plan.trailers[0] === orig[0]);
check("swapTrailers: new trailers array", sw.trailers !== plan.trailers && sw !== plan);
eq("swapTrailers: totalUnits unchanged", sw.totalUnits, plan.totalUnits);
eq("swapTrailers: totalStacks unchanged", sw.totalStacks, plan.totalStacks);
check("swapTrailers: consolidation carried over", sw.consolidation === plan.consolidation);
check("swapTrailers: balance/warnings carried over", sw.balance === plan.balance && sw.warnings === plan.warnings);
throwsRange("swapTrailers: a === b → RangeError", () => swapTrailers(plan, 2, 2));
throwsRange("swapTrailers: negative → RangeError", () => swapTrailers(plan, -1, 2));
throwsRange("swapTrailers: index ≥ length → RangeError", () => swapTrailers(plan, 0, 4));

// ── buildBolSwap (INV 4650 shapes) ───────────────────────────────────────────────────────────
const bolA: SwapBolRow = {
  id: "bol-a",
  bol_number: "4650-01",
  commodity_description: "EPS FOAM BLOCKS\n1.0# 4x48x96 (120)\n1.0# 6x48x96 (40)",
  package_qty: "557",
  handling_unit_qty: "26",
  weight: "8355",
  load_manifest: JSON.stringify([{ skuId: "P1", name: "4x48x96", qty: 120 }, { skuId: "P2", name: "6x48x96", qty: 40 }]),
  render_overrides: JSON.stringify({ carrierName: "Seal", zoneColumns: { z: "A" }, _pos: { x: 1 } }),
};
const bolB: SwapBolRow = {
  id: "bol-b",
  bol_number: "4650-04",
  commodity_description: "EPS FOAM BLOCKS\n1.5# 12x48x96 (60)",
  package_qty: "669",
  handling_unit_qty: "30",
  weight: "10035",
  load_manifest: JSON.stringify([{ skuId: "P3", name: "12x48x96", qty: 60 }]),
  render_overrides: null,
};
const [pa, pb] = buildBolSwap(bolA, bolB);
for (const f of SWAP_BOL_FIELDS) {
  eq(`buildBolSwap: a.${f} ← b`, pa.values[f], bolB[f]);
  eq(`buildBolSwap: b.${f} ← a`, pb.values[f], bolA[f]);
}
eq("buildBolSwap: patch ids stay on own rows", [pa.id, pb.id], ["bol-a", "bol-b"]);
eq("buildBolSwap: a keeps carrierName/_pos, loses zoneColumns", pa.render_overrides && JSON.parse(pa.render_overrides), { carrierName: "Seal", _pos: { x: 1 } });
eq("buildBolSwap: b gains a's zoneColumns", pb.render_overrides && JSON.parse(pb.render_overrides), { zoneColumns: { z: "A" } });
const nullA: SwapBolRow = { ...bolA, package_qty: null, weight: null, load_manifest: null };
const [na, nb] = buildBolSwap(nullA, bolB);
eq("buildBolSwap: nulls cross (b gets null)", [nb.values.package_qty, nb.values.weight, nb.values.load_manifest], [null, null, null]);
eq("buildBolSwap: nulls cross (a gets value)", na.values.package_qty, "669");
const applied = (row: SwapBolRow, p: typeof pa): SwapBolRow => ({ ...row, ...p.values, render_overrides: p.render_overrides });
const a2 = applied(bolA, pa);
const b2 = applied(bolB, pb);
const [ra, rb] = buildBolSwap(a2, b2);
// render_overrides compared parsed: key order may differ after a round trip, the content may not.
const sortKeys = (v: any): any =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
const norm = (r: SwapBolRow) => ({ ...r, render_overrides: r.render_overrides && sortKeys(JSON.parse(r.render_overrides)) });
eq("buildBolSwap: swap twice → original a", norm(applied(a2, ra)), norm(bolA));
eq("buildBolSwap: swap twice → original b", norm(applied(b2, rb)), norm(bolB));

// ── moveZoneColumns ──────────────────────────────────────────────────────────────────────────
eq("moveZoneColumns: source replaces target's",
  JSON.parse(moveZoneColumns('{"zoneColumns":{"z":"old"},"carrierName":"X"}', '{"zoneColumns":{"z":"new"}}')!),
  { zoneColumns: { z: "new" }, carrierName: "X" });
eq("moveZoneColumns: other target keys kept",
  JSON.parse(moveZoneColumns('{"carrierName":"X","_pos":{"y":2}}', '{"zoneColumns":[1,2],"carrierName":"Y"}')!),
  { carrierName: "X", _pos: { y: 2 }, zoneColumns: [1, 2] });
eq("moveZoneColumns: source without zoneColumns removes target's",
  JSON.parse(moveZoneColumns('{"zoneColumns":{"z":1},"carrierName":"X"}', '{"carrierName":"Y"}')!),
  { carrierName: "X" });
eq("moveZoneColumns: both null → null", moveZoneColumns(null, null), null);
eq("moveZoneColumns: malformed target → {}", JSON.parse(moveZoneColumns("{not json", '{"zoneColumns":{"z":1}}')!), { zoneColumns: { z: 1 } });
eq("moveZoneColumns: array target → {}", moveZoneColumns("[1,2]", null), null);
eq("moveZoneColumns: result {} → null", moveZoneColumns('{"zoneColumns":{"z":1}}', null), null);

// ── parseSwapRequest ─────────────────────────────────────────────────────────────────────────
eq("parse: good body", parseSwapRequest({ job_id: "job-1", load_a: 1, load_b: 4 }), { ok: true, jobId: "job-1", loadA: 1, loadB: 4 });
eq("parse: string number coerced", parseSwapRequest({ job_id: "job-1", load_a: "2", load_b: 3 }), { ok: true, jobId: "job-1", loadA: 2, loadB: 3 });
eq("parse: missing job_id", parseSwapRequest({ load_a: 1, load_b: 2 }).ok, false);
eq("parse: blank job_id", parseSwapRequest({ job_id: "  ", load_a: 1, load_b: 2 }).ok, false);
eq("parse: equal loads", parseSwapRequest({ job_id: "j", load_a: 2, load_b: 2 }).ok, false);
eq("parse: load 0", parseSwapRequest({ job_id: "j", load_a: 0, load_b: 2 }).ok, false);
eq("parse: load -1", parseSwapRequest({ job_id: "j", load_a: 1, load_b: -1 }).ok, false);
eq("parse: load 1.5", parseSwapRequest({ job_id: "j", load_a: 1.5, load_b: 2 }).ok, false);
eq("parse: missing load", parseSwapRequest({ job_id: "j", load_a: 1 }).ok, false);
eq("parse: non-object body", parseSwapRequest("job_id=1").ok, false);
eq("parse: null body", parseSwapRequest(null).ok, false);
eq("parse: array body", parseSwapRequest([1, 2]).ok, false);

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `  (${r.detail})`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
