// src/lib/processes.selfcheck.ts — ord-line-01
// Self-check for the "every order needs Main Line or Blue Line" rule (processes.ts). No DB, no network.
// Run with: npx tsx src/lib/processes.selfcheck.ts   (from cutting-pilot/). Exits 1 on any failure.
import { hasProductionLine, LINE_REQUIRED_MESSAGE, PRODUCTION_LINES } from "./processes";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}, expected ${e}`);
}

eq("[] → false", hasProductionLine([]), false);
eq("CC only → false", hasProductionLine(["Cross Cutter"]), false);
eq("HC + LAM → false", hasProductionLine(["Hole Cutter", "Laminate"]), false);
eq("ML → true", hasProductionLine(["Main Line"]), true);
eq("BL → true", hasProductionLine(["Blue Line"]), true);
eq("CC + ML → true", hasProductionLine(["Cross Cutter", "Main Line"]), true);
eq("object form with BL → true", hasProductionLine([{ name: "Cross Cutter" }, { name: "Blue Line" }]), true);
eq("object form without ML/BL → false", hasProductionLine([{ name: "Hole Cutter" }, { name: "Laminate" }]), false);
eq("unknown names → false", hasProductionLine(["main line", "Mainline", "ML", "Blue"]), false);
eq("PRODUCTION_LINES", PRODUCTION_LINES, ["Main Line", "Blue Line"]);
check("message names both lines", LINE_REQUIRED_MESSAGE.includes("Main Line") && LINE_REQUIRED_MESSAGE.includes("Blue Line"));

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `  (${r.detail})`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
