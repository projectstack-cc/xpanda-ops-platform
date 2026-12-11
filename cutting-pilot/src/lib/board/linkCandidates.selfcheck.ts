// src/lib/board/linkCandidates.selfcheck.ts
// lgx-link-01 — guarded dev self-check for linkCandidates.ts (the server-fed trailer-group link
// picker). Mirrors linkedGroups.selfcheck.ts's shape. Not part of the production build path.
// Run: npx tsx --tsconfig tsconfig.json src/lib/board/linkCandidates.selfcheck.ts
import { linkCandidates, type LinkCandidateRow } from "./linkCandidates";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

const D = "2026-12-14";
const row = (
  id: string,
  g: string | null = null,
  opts: { date?: string | null; archived?: boolean; inv?: string; customer?: string } = {},
): LinkCandidateRow => ({
  id,
  customer: opts.customer ?? `C-${id}`,
  invoice_number: opts.inv ?? id,
  ship_date: opts.date === undefined ? D : opts.date,
  trailer_group_id: g,
  archived_at: opts.archived ? "2026-12-01 00:00:00" : null,
});

export function runLinkCandidatesSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });
  const eq = (name: string, got: unknown, want: unknown) =>
    check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  const ids = (r: ReturnType<typeof linkCandidates>) => r.candidates.map((c) => c.id);

  // 1. Ungrouped self sees ungrouped rows + groups with room; a full group is hidden.
  {
    const self = row("s");
    const day = [self, row("u1"), row("a", "G1"), row("b", "G1"),
      row("f1", "GF"), row("f2", "GF"), row("f3", "GF"), row("f4", "GF")];
    const r = linkCandidates(self, day);
    eq("ungrouped self: ungrouped + non-full groups", ids(r), ["u1", "a", "b"]);
    eq("ungrouped self: group_size 0, not full", [r.group_size, r.group_full], [0, false]);
    eq("candidate group_size reported", r.candidates.map((c) => c.group_size), [0, 2, 2]);
  }

  // 2. Grouped self sees only ungrouped rows (never another group, never its own members).
  {
    const self = row("s", "G1");
    const r = linkCandidates(self, [self, row("m", "G1"), row("u1"), row("x", "G2")]);
    eq("grouped self: only ungrouped", ids(r), ["u1"]);
    eq("grouped self: group_size counts self", r.group_size, 2);
  }

  // 3. Full group → empty with group_full.
  {
    const self = row("s", "G1");
    const r = linkCandidates(self, [row("a", "G1"), row("b", "G1"), row("c", "G1"), row("u1")]);
    eq("full group: empty", ids(r), []);
    eq("full group: group_full true, size 4", [r.group_full, r.group_size], [true, 4]);
  }

  // 4. Different ship date excluded.
  eq("different date excluded", ids(linkCandidates(row("s"), [row("u1"), row("o", null, { date: "2026-12-15" })])), ["u1"]);

  // 5. Archived target excluded but counted toward its group's size (legacy COUNT(*) has no archive filter).
  {
    const day = [row("a", "G1"), row("b", "G1"), row("c", "G1", { archived: true }), row("z", null, { archived: true })];
    const r = linkCandidates(row("s"), day);
    eq("archived target excluded", ids(r), ["a", "b"]);
    eq("archived member counted in group size", r.candidates.map((c) => c.group_size), [3, 3]);
    const full = linkCandidates(row("s"), [...day, row("d", "G1")]);
    eq("archived member pushes group to full", ids(full), []);
  }

  // 6. Archived self → empty.
  eq("archived self: empty", ids(linkCandidates(row("s", null, { archived: true }), [row("u1")])), []);

  // 7. Unset ship date matches unset only.
  {
    const self = row("s", null, { date: null });
    const r = linkCandidates(self, [row("n1", null, { date: null }), row("n2", null, { date: "" }), row("n3", null, { date: "  " }), row("d1")]);
    eq("unset date matches unset only", ids(r), ["n1", "n2", "n3"]);
  }

  // 8. Trimmed dates match.
  eq("trimmed dates match", ids(linkCandidates(row("s"), [row("t", null, { date: "2026-12-14 " })])), ["t"]);

  // 9. Sort: ungrouped first, then invoice, then customer.
  {
    const day = [row("g", "G1", { inv: "100" }), row("u2", null, { inv: "300" }), row("u1", null, { inv: "200", customer: "B" }),
      row("u0", null, { inv: "200", customer: "A" })];
    eq("sort order", ids(linkCandidates(row("s"), day)), ["u0", "u1", "u2", "g"]);
  }

  // 10. Self not in sameDay still counts toward its own group; duplicate self rows aren't double-counted.
  {
    const self = row("s", "G1");
    eq("self absent from sameDay counted", linkCandidates(self, [row("m", "G1")]).group_size, 2);
    eq("self present in sameDay not double-counted", linkCandidates(self, [self, row("m", "G1")]).group_size, 2);
  }

  return { pass: results.every((x) => x.pass), results };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("linkCandidates.selfcheck.ts")) {
  const { pass, results } = runLinkCandidatesSelfCheck();
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `  → ${r.detail}`}`);
  console.log(`${results.filter((r) => r.pass).length}/${results.length} passed`);
  if (!pass) process.exit(1);
}
