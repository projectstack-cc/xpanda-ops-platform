// scripts/change-alerts-parity.mjs
// chg-01: legacy ↔ v2 parity for the change-warning rules. Feeds the same fixtures to
//   - v2      src/lib/changeAlerts.ts
//   - legacy  ../_worker.js/lib/changeAlerts.js   (Classic Job Board PUT)
// and compares the diffs and summaries byte for byte. Exit code 1 on any mismatch.
// Run with: node scripts/change-alerts-parity.mjs   (from cutting-pilot/; Node 22.6+ strips the .ts natively)
import * as v2 from "../src/lib/changeAlerts.ts";
import * as legacy from "../../_worker.js/lib/changeAlerts.js";

const L = (id, part_number, dimensions, quantity, extra = {}) => ({
  id, part_number, description: "", quantity, dimensions, density: "1.0", ...extra,
});
const base = [L("a", "P1", "4x48x96", 120), L("b", "P2", "6x48x96", 20), L("c", "HB2", "", 10, { description: '2" Holey' })];

const LINE_FIXTURES = [
  // 1. Classic form resave with a qty edit (string qty, ids present, zone fields riding along)
  { name: "qty edit by id", before: base, after: [{ ...base[0], quantity: "140", zone_label: "A" }, base[1], base[2]] },
  // 2. QB-style list (no ids): a dims change + an added line + a removed line
  { name: "no-id add/remove/dims", before: base, after: [L(null, "P1", "4x48x94", 120), L(null, "P2", "6x48x96", 25), L(null, "P9", "6x48x96", 20)] },
  // 3. Long list, every qty changed → the 140-char cut
  { name: "140 cut", before: Array.from({ length: 12 }, (_, i) => L(`i${i}`, `P${i}`, `${i + 1}x48x96`, 10)),
    after: Array.from({ length: 12 }, (_, i) => L(`i${i}`, `P${i}`, `${i + 1}x48x96`, 11, { density: i % 2 ? "1.5" : "1.0" })) },
];
const SHIP_FIXTURES = [
  { name: "carrier", before: { carrier: "Seal Express", load_count: 2 }, after: { carrier: "XPanda Truck" } },
  { name: "address + loads", before: { ship_to_street: "1 Main St", load_count: 2 }, after: { ship_to_street: "2 Main St", load_count: "3" } },
  { name: "resend unchanged", before: { carrier: "Seal", ship_to_zip: null, load_count: null }, after: { carrier: " Seal ", ship_to_zip: "", load_count: 1 } },
];

let fails = 0;
const cmp = (name, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n   v2:     ${JSON.stringify(a)}\n   legacy: ${JSON.stringify(b)}`}`);
};

for (const f of LINE_FIXTURES) {
  const d2 = v2.diffLines(f.before, f.after);
  const dl = legacy.diffLines(f.before, f.after);
  cmp(`${f.name}: diff`, d2, dl);
  cmp(`${f.name}: summary`, d2 && v2.summarizeLines(d2), dl && legacy.summarizeLines(dl));
  cmp(`${f.name}: bol summary`, d2 && v2.summarizeLines(d2, v2.LINES_BOL_PREFIX), dl && legacy.summarizeLines(dl, legacy.LINES_BOL_PREFIX));
  console.log(`      → ${d2 ? v2.summarizeLines(d2) : "(null)"}`);
}
for (const f of SHIP_FIXTURES) {
  const s2 = v2.diffShipping(f.before, f.after);
  const sl = legacy.diffShipping(f.before, f.after);
  cmp(`${f.name}: shipping diff`, s2, sl);
  cmp(`${f.name}: shipping summary`, s2 && v2.summarizeShipping(s2), sl && legacy.summarizeShipping(sl));
}
for (const j of [{ status: "done" }, { status: "shipped" }, { status: "loading", archived_at: "x" }]) {
  cmp(`isOnSchedule ${JSON.stringify(j)}`, v2.isOnSchedule(j), legacy.isOnSchedule(j));
}
cmp("ON_SCHEDULE_STATUSES", [...v2.ON_SCHEDULE_STATUSES], [...legacy.ON_SCHEDULE_STATUSES]);

console.log(fails ? `\n${fails} mismatch(es)` : "\nparity OK");
process.exit(fails ? 1 : 0);
