// src/lib/cutting/blockRequests.ts — br-01
// Block Requests: a Main Line / Blue Line operator asks the Cross Cutter for trimmed blocks or chunks.
// Pure helpers only (no DB, no clock) — validation, the auto assignment label, the line-facing
// status (always derived from the LIVE assignment, never copied into the request row), and the
// "next up" insertion index into the active Cross Cutter queue. Self-check: blockRequests.selfcheck.ts.

export const BR_LINES = ["Main Line", "Blue Line"] as const;
export const BR_TYPES = ["trimmed", "chunks"] as const; // labels: "Trimmed blocks" / "Chunks"
export const BR_NEEDED_BY = ["asap", "this_shift"] as const; // labels: "ASAP" / "This shift"

export type BrLine = (typeof BR_LINES)[number];
export type BrType = (typeof BR_TYPES)[number];
export type BrNeededBy = (typeof BR_NEEDED_BY)[number];

export const BR_TYPE_LABELS: Record<BrType, string> = { trimmed: "Trimmed blocks", chunks: "Chunks" };
export const BR_NEEDED_BY_LABELS: Record<BrNeededBy, string> = { asap: "ASAP", this_shift: "This shift" };

export interface BrCreateValue {
  line: BrLine;
  request_type: BrType;
  qty: number;
  size_text: string | null;
  job_id: string | null;
  needed_by: BrNeededBy;
  note: string | null;
}

function includes<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/** Trim an optional text field; blank → null; too long → error. */
function optText(v: unknown, max: number, field: string): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v == null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: `${field} must be text.` };
  const t = v.trim();
  if (!t) return { ok: true, value: null };
  if (t.length > max) return { ok: false, error: `${field} must be ${max} characters or fewer.` };
  return { ok: true, value: t };
}

export function validateCreate(body: unknown): { ok: true; value: BrCreateValue } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Invalid request body." };
  const b = body as Record<string, unknown>;

  if (!includes(BR_LINES, b.line)) return { ok: false, error: "line must be Main Line or Blue Line." };
  if (!includes(BR_TYPES, b.request_type)) return { ok: false, error: "request_type must be trimmed or chunks." };

  let neededBy: BrNeededBy = "asap";
  if (b.needed_by != null) {
    if (!includes(BR_NEEDED_BY, b.needed_by)) return { ok: false, error: "needed_by must be asap or this_shift." };
    neededBy = b.needed_by;
  }

  const qty = b.qty;
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > 999) {
    return { ok: false, error: "qty must be a whole number from 1 to 999." };
  }

  const size = optText(b.size_text, 60, "size_text");
  if (!size.ok) return size;
  const note = optText(b.note, 200, "note");
  if (!note.ok) return note;

  let jobId: string | null = null;
  if (b.job_id != null) {
    if (typeof b.job_id !== "string" || !b.job_id.trim()) return { ok: false, error: "job_id must be a non-empty string." };
    jobId = b.job_id.trim();
  }

  return {
    ok: true,
    value: { line: b.line, request_type: b.request_type, qty, size_text: size.value, job_id: jobId, needed_by: neededBy, note: note.value },
  };
}

/** Auto label for the cc_assignments row, e.g. "Main Line request · Chunks · INV 4527" (INV part omitted if none). */
export function assignmentLabel(r: { line: string; request_type: string; invoice_number: string | null }): string {
  const type = includes(BR_TYPES, r.request_type) ? BR_TYPE_LABELS[r.request_type] : r.request_type;
  const parts = [`${r.line} request`, type];
  const inv = (r.invoice_number || "").trim();
  if (inv) parts.push(`INV ${inv}`);
  return parts.join(" · ");
}

/** Line-facing status derived from the request + its live assignment (null = row missing). */
export type BrDisplayStatus = "sent" | "accepted" | "cutting" | "done" | "removed" | "declined" | "cancelled";

export function displayStatus(reqStatus: string, assignment: { status: string } | null): BrDisplayStatus {
  switch (reqStatus) {
    case "pending":
      return "sent";
    case "accepted":
      if (!assignment) return "removed"; // a manager deleted the assignment
      if (assignment.status === "in_progress") return "cutting";
      if (assignment.status === "complete") return "done";
      return "accepted";
    case "declined":
      return "declined";
    case "cancelled":
      return "cancelled";
    default:
      return "sent";
  }
}

/**
 * "Next up" insertion index into the active Cross Cutter queue (status != 'complete', already sorted
 * by sort_order ASC, created_at ASC). The new item goes AFTER the last item that is either
 * in_progress OR came from an earlier accepted block request (so requests stay first-come-first-served
 * and never jump ahead of each other or of work being cut). Returns 0 when neither exists.
 */
export function nextUpIndex(active: { id: string; status: string; fromRequest: boolean }[]): number {
  let last = -1;
  active.forEach((a, i) => {
    if (a.status === "in_progress" || a.fromRequest) last = i;
  });
  return last + 1;
}
