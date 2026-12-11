// src/lib/cutting/blockRequests.selfcheck.ts — br-01
// Self-check for blockRequests.ts. Run from cutting-pilot/:
//   npx tsx --tsconfig tsconfig.json src/lib/cutting/blockRequests.selfcheck.ts
// Exits 1 on any failure.
import { assignmentLabel, displayStatus, nextUpIndex, validateCreate } from "./blockRequests";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  results.push({ name, pass: a === e, detail: `got ${a}, expected ${e}` });
}

// ── nextUpIndex ──
const ip = (id: string) => ({ id, status: "in_progress", fromRequest: false });
const open = (id: string) => ({ id, status: "open", fromRequest: false });
const req = (id: string) => ({ id, status: "open", fromRequest: true });
eq("next: [] → 0", nextUpIndex([]), 0);
eq("next: [ip, open] → 1 (prod today: #4644 ip, #4645 open)", nextUpIndex([ip("4644"), open("4645")]), 1);
eq("next: [ip, req, open] → 2", nextUpIndex([ip("a"), req("b"), open("c")]), 2);
eq("next: [open, open] → 0", nextUpIndex([open("a"), open("b")]), 0);
eq("next: [ip, open, req(moved down), open] → 3", nextUpIndex([ip("a"), open("b"), req("c"), open("d")]), 3);
eq("next: [open, ip] → 2", nextUpIndex([open("a"), ip("b")]), 2);
eq("next: in_progress request counts once", nextUpIndex([{ id: "a", status: "in_progress", fromRequest: true }, open("b")]), 1);

// ── validateCreate ──
const base = { line: "Main Line", request_type: "chunks", qty: 4 };
eq("create: minimal ok, defaults", validateCreate(base), {
  ok: true,
  value: { line: "Main Line", request_type: "chunks", qty: 4, size_text: null, job_id: null, needed_by: "asap", note: null },
});
eq("create: full ok, trims", validateCreate({ ...base, line: "Blue Line", request_type: "trimmed", qty: 999, size_text: "  174/24 ", job_id: " j1 ", needed_by: "this_shift", note: "  for INV 4527  " }), {
  ok: true,
  value: { line: "Blue Line", request_type: "trimmed", qty: 999, size_text: "174/24", job_id: "j1", needed_by: "this_shift", note: "for INV 4527" },
});
eq("create: blank size/note → null", validateCreate({ ...base, size_text: "   ", note: "" }), {
  ok: true,
  value: { line: "Main Line", request_type: "chunks", qty: 4, size_text: null, job_id: null, needed_by: "asap", note: null },
});
const rejects: [string, unknown][] = [
  ["null body", null],
  ["array body", []],
  ["bad line", { ...base, line: "Cross Cutter" }],
  ["missing line", { request_type: "chunks", qty: 1 }],
  ["bad type", { ...base, request_type: "holes" }],
  ["bad needed_by", { ...base, needed_by: "tomorrow" }],
  ["qty 0", { ...base, qty: 0 }],
  ["qty 1000", { ...base, qty: 1000 }],
  ["qty 2.5", { ...base, qty: 2.5 }],
  ["qty string", { ...base, qty: "4" }],
  ["qty missing", { line: "Main Line", request_type: "chunks" }],
  ["size 61 chars", { ...base, size_text: "x".repeat(61) }],
  ["size non-string", { ...base, size_text: 5 }],
  ["note 201 chars", { ...base, note: "x".repeat(201) }],
  ["job_id empty", { ...base, job_id: "  " }],
  ["job_id number", { ...base, job_id: 7 }],
];
for (const [name, body] of rejects) {
  const r = validateCreate(body);
  results.push({ name: `create rejects: ${name}`, pass: r.ok === false && typeof (r as any).error === "string", detail: JSON.stringify(r) });
}
eq("create: size exactly 60 ok", validateCreate({ ...base, size_text: "x".repeat(60) }).ok, true);
eq("create: note exactly 200 ok", validateCreate({ ...base, note: "x".repeat(200) }).ok, true);
eq("create: qty 1 ok", validateCreate({ ...base, qty: 1 }).ok, true);

// ── assignmentLabel ──
eq("label with INV", assignmentLabel({ line: "Main Line", request_type: "chunks", invoice_number: "4527" }), "Main Line request · Chunks · INV 4527");
eq("label without INV", assignmentLabel({ line: "Blue Line", request_type: "trimmed", invoice_number: null }), "Blue Line request · Trimmed blocks");
eq("label blank INV", assignmentLabel({ line: "Blue Line", request_type: "trimmed", invoice_number: " " }), "Blue Line request · Trimmed blocks");

// ── displayStatus ──
eq("status pending → sent", displayStatus("pending", null), "sent");
eq("status accepted+open → accepted", displayStatus("accepted", { status: "open" }), "accepted");
eq("status accepted+in_progress → cutting", displayStatus("accepted", { status: "in_progress" }), "cutting");
eq("status accepted+complete → done", displayStatus("accepted", { status: "complete" }), "done");
eq("status accepted+null → removed", displayStatus("accepted", null), "removed");
eq("status declined → declined", displayStatus("declined", null), "declined");
eq("status cancelled → cancelled", displayStatus("cancelled", null), "cancelled");

const failed = results.filter((r) => !r.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`blockRequests selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
