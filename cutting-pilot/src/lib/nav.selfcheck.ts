// src/lib/nav.selfcheck.ts — nav-01
// Self-check for the top-nav model (nav.ts). No DB, no network.
// Run with: npx tsx src/lib/nav.selfcheck.ts   (from cutting-pilot/). Exits 1 on any failure.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ADMIN_ITEM, NAV_GROUPS, NAV_ICONS, activeGroup, activeHref, visibleGroups } from "./nav";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}, expected ${e}`);
}

// --- activeHref: longest prefix ---
const active: [string, string | null, string | null][] = [
  ["/v2/logistics", "/v2/logistics", "logistics"],
  ["/v2/logistics/load-builder", "/v2/logistics/load-builder", "logistics"],
  ["/v2/logistics/load-builder/whatever", "/v2/logistics/load-builder", "logistics"],
  ["/v2/logistics/loading", "/v2/logistics/loading", "logistics"],
  ["/v2/logistics/bol-email", "/v2/logistics/bol-email", "logistics"],
  ["/v2/logistics/invoice-analytics", "/v2/logistics/invoice-analytics", "logistics"],
  ["/v2/loading", "/v2/loading", "logistics"],
  ["/v2/blocks/calculator", "/v2/blocks/calculator", "tools"],
  ["/v2/blocks", "/v2/blocks", "tools"],
  ["/v2/qc/marina", "/v2/qc/marina", "quality"],
  ["/v2/qc", "/v2/qc", "quality"],
  ["/v2/schedule/desk", "/v2/schedule/desk", "orders"],
  ["/v2/schedule", "/v2/schedule", "orders"],
  ["/v2/safety/manage", "/v2/safety/manage", "quality"],
  ["/v2/safety/training/abc", "/v2/safety", "quality"],
  ["/v2/cutting", "/v2/cutting", "floor"],
  ["/v2/cutting/crosscutter", "/v2/cutting/crosscutter", "floor"],
  ["/v2/production/tv", "/v2/production/tv", "floor"],
  ["/v2/production/schedule", "/v2/production/schedule", "floor"],
  ["/v2/admin", "/v2/admin", null],
  ["/manufacturing/", null, null],
  ["/v2/dock", null, null],
  ["/v2/carrier", null, null],
  ["/v2/boardroom", null, null], // segment boundary: not Job Board
];
for (const [path, href, group] of active) {
  eq(`activeHref(${path})`, activeHref(path), href);
  eq(`activeGroup(${path})`, activeGroup(path), group);
}
check("Load Builder path does not make Dashboard active", activeHref("/v2/logistics/load-builder") !== "/v2/logistics");
check("Block Calculator path does not make Taper Nesting active", activeHref("/v2/blocks/calculator") !== "/v2/blocks");

// --- visibleGroups ---
const allItems = NAV_GROUPS.flatMap((g) => g.items);
const admin = visibleGroups(true, {});
eq("admin: every group", admin.map((g) => g.id), ["orders", "logistics", "floor", "tools", "quality"]);
eq("admin: every item", admin.reduce((n, g) => n + g.items.length, 0), allItems.length);
check("admin: no group single", admin.every((g) => !g.single));
eq("admin: Logistics has six items", admin.find((g) => g.id === "logistics")?.items.length, 6);

eq("no perms: no groups", visibleGroups(false, {}), []);
eq("edit-only (no view) grants nothing", visibleGroups(false, { jobs: { edit: true } }), []);

const one = visibleGroups(false, { qc: { view: true } });
eq("one item: one group", one.map((g) => g.id), ["quality"]);
eq("one item: single flag", one[0]?.single, true);
eq("one item: label is the item's", one[0]?.items.map((i) => i.label), ["QC"]);

const many = visibleGroups(false, {
  "logistics.dashboard": { view: true },
  "logistics.loading": { view: true },
  "manufacturing.calculators": { view: true },
});
eq("many: groups", many.map((g) => g.id), ["logistics", "tools"]);
eq("many: logistics items", many[0]?.items.map((i) => i.label), ["Dashboard", "Dock loading", "Invoice analytics"]);
eq("many: logistics not single", many[0]?.single, false);
eq("many: tools single", many[1]?.single, true);

const cutting = visibleGroups(false, { "manufacturing.cutting": { view: true }, notes: { view: true } });
eq("cutting team: Floor only", cutting.map((g) => g.id), ["floor"]);
eq("cutting team: Floor items", cutting[0]?.items.map((i) => i.label), ["Cutting lines", "Cross Cutter", "Shift Notes"]);

// Production TV: any-of production.tv / production.log
const tvOnly = visibleGroups(false, { "production.tv": { view: true } });
eq("production.tv alone: Production TV only", tvOnly[0]?.items.map((i) => i.label), ["Production TV"]);
eq("production.tv alone: single", tvOnly[0]?.single, true);
const logOnly = visibleGroups(false, { "production.log": { view: true } });
eq("production.log alone: log + TV", logOnly[0]?.items.map((i) => i.label), ["Production log", "Production TV"]);

// --- every href is gated by middleware on the item's perm(s) (middleware.ts parsed as text) ---
const mwSrc = readFileSync(join(__dirname, "..", "middleware.ts"), "utf8");
const mapBody = mwSrc.slice(mwSrc.indexOf("const PERMISSION_MAP"), mwSrc.indexOf("];", mwSrc.indexOf("const PERMISSION_MAP")));
const rows: { prefix: string; keys: string[] }[] = [];
for (const m of Array.from(mapBody.matchAll(/\{\s*prefix:\s*"([^"]+)",\s*keys:\s*\[([^\]]*)\]\s*\}/g))) {
  rows.push({ prefix: m[1], keys: Array.from(m[2].matchAll(/"([^"]+)"/g)).map((k) => k[1]) });
}
check("middleware PERMISSION_MAP parsed", rows.length > 40, `parsed ${rows.length} rows`);
for (const item of [...allItems, ADMIN_ITEM]) {
  const row = rows.find((r) => item.href.startsWith(r.prefix)); // first match wins, as in middleware
  check(
    `middleware gates ${item.href} on [${item.perms.join(", ")}]`,
    !!row && item.perms.every((p) => row.keys.includes(p)),
    row ? `first row ${row.prefix} → [${row.keys.join(", ")}]` : "no PERMISSION_MAP row",
  );
}

// --- every href unique ---
const hrefs = [...allItems, ADMIN_ITEM].map((i) => i.href);
eq("hrefs unique", new Set(hrefs).size, hrefs.length);

// --- home-01: every item (and the Admin gear) has an icon from NAV_ICONS (the home tiles render it) ---
for (const item of [...allItems, ADMIN_ITEM]) {
  check(`icon for ${item.href}`, typeof item.icon === "string" && (NAV_ICONS as readonly string[]).includes(item.icon), `icon ${JSON.stringify(item.icon)}`);
}
// The home itself (/v2) is not a nav item: no group lights up there.
eq("activeHref(/v2)", activeHref("/v2"), null);

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `  — ${r.detail}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
