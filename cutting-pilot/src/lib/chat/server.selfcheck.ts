// src/lib/chat/server.selfcheck.ts — chat-02
// Self-check for the pure bits of server.ts (+ the chat-02 seed tweak). Run from cutting-pilot/:
//   npx tsx --tsconfig tsconfig.json src/lib/chat/server.selfcheck.ts
// Exits 1 on any failure.
import type { AdminTerm } from "./filter";
import { buildFilter } from "./filter";
import { SEED_TERMS } from "./seedTerms";
import { daysAgo, likeEscape, now, resolveFilter, toUpperBound, TS_RE, type FilterCache } from "./server";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  results.push({ name, pass: a === e, detail: `got ${a}, expected ${e}` });
}

async function main() {
  // ── now / daysAgo ──
  const at = new Date("2026-12-11T08:00:00.789Z");
  eq("now: UTC YYYY-MM-DD HH:MM:SS", now(at), "2026-12-11 08:00:00");
  eq("now: default matches TS_RE", TS_RE.test(now()), true);
  eq("daysAgo(90)", daysAgo(90, at), "2026-09-12 08:00:00");
  eq("daysAgo(365)", daysAgo(365, at), "2025-12-11 08:00:00");
  eq("daysAgo(0)", daysAgo(0, at), "2026-12-11 08:00:00");
  eq("daysAgo sorts as text", daysAgo(91, at) < daysAgo(90, at) && daysAgo(90, at) < daysAgo(10, at), true);
  eq("toUpperBound date", toUpperBound("2026-12-11"), "2026-12-11 23:59:59");
  eq("toUpperBound ts", toUpperBound("2026-12-11 10:00:00"), "2026-12-11 10:00:00");
  eq("likeEscape", likeEscape("50%_a\\b"), "50\\%\\_a\\\\b");

  // ── filter cache (fake key provider) ──
  const cache: FilterCache = { key: null, fn: null };
  let key = "0|";
  let terms: AdminTerm[] = [];
  let loads = 0;
  const get = () => resolveFilter(cache, async () => key, async () => { loads++; return terms; });
  const f1 = await get();
  eq("cache: first call loads terms", loads, 1);
  const f2 = await get();
  eq("cache: same key → no reload", loads, 1);
  eq("cache: same key → same function", f1 === f2, true);
  eq("cache: testword passes before admin add", f2("testword").ok, true);
  terms = [{ term: "testword", lang: "any", mode: "block" }];
  key = "1|2026-12-11 08:00:00";
  const f3 = await get();
  eq("cache: key change → reload", loads, 2);
  eq("cache: new admin block applies", f3("testword").ok, false);
  await get();
  eq("cache: stable again", loads, 2);
  terms = [];
  key = "0|";
  const f4 = await get();
  eq("cache: delete → reload", loads, 3);
  eq("cache: deleted term unblocks", f4("testword").ok, true);

  // ── chat-02 seed tweak ──
  const f = buildFilter(SEED_TERMS, []);
  for (const t of ["i'll kill", "ill kill", "i will kill"]) {
    eq(`seed: "${t}" removed`, SEED_TERMS.some((s) => s.term === t), false);
  }
  for (const t of ["kill you", "kill yourself", "kys"]) {
    eq(`seed: "${t}" kept`, SEED_TERMS.some((s) => s.term === t), true);
  }
  eq("PASS: I'll kill the power to line 3", f("I'll kill the power to line 3").ok, true);
  eq("PASS: I will kill the saw at 2", f("I will kill the saw at 2").ok, true);
  eq("BLOCK: kill you", f("I'll kill you").ok, false);
  eq("BLOCK: kill yourself", f("go kill yourself").ok, false);

  const failed = results.filter((r) => !r.pass);
  for (const x of failed) console.log(`FAIL ${x.name}: ${x.detail}`);
  console.log(`chat server selfcheck: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
