// src/lib/changeAlerts.selfcheck.ts
// chg-01: guarded dev self-check for changeAlerts.ts's pure rules — no D1.
// Run: npx tsx --tsconfig tsconfig.json src/lib/changeAlerts.selfcheck.ts   (from cutting-pilot/)
import { BOARD_ACTIVE_STATUSES } from "@/lib/board/statusOptions";
import {
  ON_SCHEDULE_STATUSES,
  SUMMARY_MAX,
  LINES_BOL_PREFIX,
  diffLines,
  diffShipping,
  isOnSchedule,
  loadTag,
  summarizeLines,
  summarizeShipping,
  summarizeLoadCarrier,
  summarizeLoadSchedule,
  summarizeShipDate,
  type LineSnap,
} from "./changeAlerts";

const results: { name: string; pass: boolean; detail?: string }[] = [];
const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });
const eq = (name: string, got: unknown, want: unknown) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));

const L = (id: string | null, part_number: string, dimensions: string, quantity: number | string, extra: Partial<LineSnap> = {}): LineSnap => ({
  id, part_number, description: "", quantity, dimensions, density: "1.0", ...extra,
});

// ── status set stays in step with the board ──────────────────────────────────────────────────
eq("ON_SCHEDULE_STATUSES == BOARD_ACTIVE_STATUSES", Array.from(ON_SCHEDULE_STATUSES).sort(), Array.from(BOARD_ACTIVE_STATUSES).sort());
eq("isOnSchedule not_started", isOnSchedule({ status: "not_started", archived_at: null }), true);
eq("isOnSchedule loading", isOnSchedule({ status: "loading", archived_at: null }), true);
eq("isOnSchedule shipped", isOnSchedule({ status: "shipped", archived_at: null }), false);
eq("isOnSchedule archived", isOnSchedule({ status: "done", archived_at: "2026-12-01T00:00:00Z" }), false);

// ── matching: id first ───────────────────────────────────────────────────────────────────────
const before = [L("a", "P1", "4x48x96", 120), L("b", "P2", "6x48x96", 20)];
eq("no change → null", diffLines(before, before.map((l) => ({ ...l }))), null);
const qty = diffLines(before, [L("a", "P1", "4x48x96", 140), L("b", "P2", "6x48x96", 20)]);
eq("qty change by id", qty?.changed, [{ label: "4x48x96", fields: { quantity: [120, 140] } }]);
eq("qty summary", qty && summarizeLines(qty), "Qty 120 → 140 on 4x48x96");
eq("qty bol summary prefix", qty && summarizeLines(qty, LINES_BOL_PREFIX), "Lines changed: Qty 120 → 140 on 4x48x96");

// id match wins even when part_number + dims changed (it's the same row, edited)
const dims = diffLines(before, [L("a", "P1", "4x48x94", 120), L("b", "P2", "6x48x96", 20)]);
eq("dims change by id → changed, not -1/+1", dims && { a: dims.added.length, r: dims.removed.length, c: dims.changed.length }, { a: 0, r: 0, c: 1 });
eq("dims summary", dims && summarizeLines(dims), "Dims 4x48x96 → 4x48x94");

// ── matching: fallback part_number + dimensions (no ids, e.g. QB) ─────────────────────────────
const noIds = before.map((l) => ({ ...l, id: null }));
eq("fallback: same lines, no ids → null", diffLines(before, noIds), null);
const fbQty = diffLines(before, [L(null, "P2", "6x48x96", 25), L(null, "P1", "4x48x96", 120)]);
eq("fallback: qty change matched by pn+dims", fbQty && summarizeLines(fbQty), "Qty 20 → 25 on 6x48x96");
// without ids a dims change can't be matched → removed + added (same as the writer's DELETE+INSERT)
const fbDims = diffLines(before, [L(null, "P1", "4x48x94", 120), L(null, "P2", "6x48x96", 20)]);
eq("fallback: dims change → +1/−1", fbDims && summarizeLines(fbDims), "+1 line (4x48x94 ×120); −1 line (4x48x96)");
// a stale/foreign id falls through to the fallback
const stale = diffLines(before, [L("zzz", "P1", "4x48x96", 120), L("b", "P2", "6x48x96", 20)]);
eq("foreign id → fallback match → null", stale, null);

// ── added / removed ─────────────────────────────────────────────────────────────────────────
const add = diffLines(before, [...before, L(null, "P3", "6x48x96", 20)]);
eq("+1 line summary", add && summarizeLines(add), "+1 line (6x48x96 ×20)");
const rem = diffLines([...before, L("c", "HB2", "", 10, { description: '2" Holey' })], before);
eq("−1 line summary uses description when no dims", rem && summarizeLines(rem), '−1 line (2" Holey)');

// ── zone-only + re-order-only → null ─────────────────────────────────────────────────────────
const zoned = before.map((l, i) => ({ ...l, offload_seq: i + 1, zone_label: "Z" + i, zone_bdft: 100 } as LineSnap));
eq("zone-only → null", diffLines(before, zoned), null);
eq("re-order only (ids) → null", diffLines(before, [before[1], before[0]]), null);
eq("re-order only (no ids) → null", diffLines(before, [noIds[1], noIds[0]]), null);

// ── normalising ─────────────────────────────────────────────────────────────────────────────
eq('qty "20" vs 20 → null', diffLines([L("a", "P", "1x1x1", 20)], [L("a", "P", "1x1x1", "20")]), null);
eq('qty "20.0" vs 20 → null', diffLines([L("a", "P", "1x1x1", 20)], [L("a", "P", "1x1x1", "20.0")]), null);
eq("whitespace collapse → null", diffLines([L("a", "P", "1x1x1", 1, { description: "Foam  block " })], [L("a", "P", "1x1x1", 1, { description: " Foam block" })]), null);
eq("null density/description == '' → null", diffLines([L("a", "P", "1x1x1", 1, { density: null, description: null })], [L("a", "P", "1x1x1", 1, { density: "", description: "" })]), null);
const dens = diffLines([L("a", "P", "1x1x1", 1)], [L("a", "P", "1x1x1", 1, { density: "1.5" })]);
eq("density summary", dens && summarizeLines(dens), "Density 1.0 → 1.5 on 1x1x1");
const desc = diffLines([L("a", "P", "1x1x1", 1)], [L("a", "P", "1x1x1", 1, { description: "new" })]);
eq("description summary", desc && summarizeLines(desc), "Description changed on 1x1x1");

// ── 140-character cut ───────────────────────────────────────────────────────────────────────
const many = Array.from({ length: 12 }, (_, i) => L(`id${i}`, `P${i}`, `${i + 1}x48x96`, 10));
const manyDiff = diffLines(many, many.map((l) => ({ ...l, quantity: 11 })));
const s = manyDiff ? summarizeLines(manyDiff) : "";
check("cut: ≤ 140", s.length <= SUMMARY_MAX, `${s.length}: ${s}`);
check("cut: ends '; +N more'", /; \+\d+ more$/.test(s), s);
const n = Number(/\+(\d+) more$/.exec(s)?.[1]);
check("cut: shown + more == 12", s.split("; ").length - 1 + n === 12, s);
const sb = manyDiff ? summarizeLines(manyDiff, LINES_BOL_PREFIX) : "";
check("cut with prefix: ≤ 140", sb.length <= SUMMARY_MAX && sb.startsWith(LINES_BOL_PREFIX), `${sb.length}: ${sb}`);
const huge = diffLines([], [L(null, "P", "x".repeat(200), 1)]);
const hs = huge ? summarizeLines(huge) : "";
check("cut: one over-long part hard-cut ≤ 140", hs.length === SUMMARY_MAX && hs.endsWith("…"), `${hs.length}`);

// ── shipping ────────────────────────────────────────────────────────────────────────────────
const job = { carrier: "Seal Express", ship_to_street: "1 Main St", ship_to_city: "Erie", load_count: 2 };
eq("carrier summary", summarizeShipping(diffShipping(job, { carrier: "XPanda Truck" })!), "Carrier Seal Express → XPanda Truck");
eq("address summary", summarizeShipping(diffShipping(job, { ship_to_street: "2 Main St" })!), "Ship-to address changed");
eq("loads summary", summarizeShipping(diffShipping(job, { load_count: 3 })!), "Loads 2 → 3");
eq("all three", summarizeShipping(diffShipping(job, { carrier: "XPanda Truck", ship_to_city: "Erie PA", load_count: "3" })!),
  "Carrier Seal Express → XPanda Truck; Ship-to address changed; Loads 2 → 3");
eq("blank carrier → —", summarizeShipping(diffShipping({ carrier: null }, { carrier: "Seal" })!), "Carrier — → Seal");
eq("same values resent → null", diffShipping(job, { carrier: " Seal  Express", ship_to_street: "1 Main St", load_count: "2" }), null);
eq("absent keys never compare", diffShipping(job, {}), null);
eq("null vs '' address → null", diffShipping({ ship_to_street2: null }, { ship_to_street2: "" }), null);
eq("load_count null vs 1 → null", diffShipping({ load_count: null }, { load_count: 1 }), null);
// ord-pickup-01: the customer-pickup flip
eq("pickup on → off", summarizeShipping(diffShipping({ method: "customer pickup" }, { method: "" })!), "No longer customer pickup");
eq("pickup off → on (leads)", summarizeShipping(diffShipping({ method: null, carrier: "Seal" }, { method: "Customer Pickup", carrier: "XPanda Truck" })!),
  "Now customer pickup; Carrier Seal → XPanda Truck");
eq("pickup unchanged → null", diffShipping({ method: " customer pickup " }, { method: "customer pickup" }), null);
eq("trailer_number is not a shipping field", diffShipping({ trailer_number: "A" }, { trailer_number: "B" }), null);

eq("loadTag(1)", loadTag(1), "L01");
eq("loadTag(12)", loadTag(12), "L12");

// ── chg-03 per-load BOL summaries ────────────────────────────────────────────────────────────
eq("load carrier", summarizeLoadCarrier(2, "Seal Express", "XPanda Truck"), "Carrier (L02) Seal Express → XPanda Truck");
eq("load carrier blank → —", summarizeLoadCarrier(1, null, " Seal "), "Carrier (L01) — → Seal");
eq("load time", summarizeLoadSchedule(1, null, ["8:00 AM", "10:00 AM"]), "Delivery time (L01) 8:00 AM → 10:00 AM");
eq("load time cleared", summarizeLoadSchedule(1, null, ["8:00 AM", ""]), "Delivery time (L01) 8:00 AM → —");
eq("load ship day", summarizeLoadSchedule(3, ["Thurs 12/10", "Fri 12/11"], null), "Ship day (L03) Thurs 12/10 → Fri 12/11");
eq("load day + time (one alert)", summarizeLoadSchedule(3, ["Thurs 12/10", "Fri 12/11"], ["8:00 AM", "10:00 AM"]),
  "Ship day (L03) Thurs 12/10 → Fri 12/11; Delivery time 8:00 AM → 10:00 AM");
eq("load ship day from none", summarizeLoadSchedule(2, [null, "Fri 12/11"], null), "Ship day (L02) — → Fri 12/11");
eq("ship date", summarizeShipDate("Thurs 12/10", "Fri 12/11"), "Ship date Thurs 12/10 → Fri 12/11");
eq("ship date cleared", summarizeShipDate("Thurs 12/10", ""), "Ship date Thurs 12/10 → —");

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `  (${r.detail})`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
