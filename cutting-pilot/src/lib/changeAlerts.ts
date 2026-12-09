// src/lib/changeAlerts.ts
// chg-01: change warnings — record line-item and BOL changes on on-schedule orders into
// `order_change_alerts` (read + acknowledged by /v2/api/change-alerts; banners are chg-02/chg-03).
// Mirrored in _worker.js/lib/changeAlerts.js (Classic Job Board PUT) until legacy retires — the
// matching, normalising and summary rules MUST stay identical (scripts/change-alerts-parity.mjs).
//
// Rules (Steve, 2026-12-08):
//   - "On the schedule" = archived_at IS NULL and status in not_started / in_production / done / loading.
//   - `lines`: the set of lines or their quantity / dimensions / density / description / part_number
//     changed. Zone fields and pure re-ordering don't count. Shown on both boards; each team acks
//     separately.
//   - `bol`: only when the job has at least one BOL. Logistics-only. Trailer # never creates one.
//   - Recording is best-effort: it runs after the save succeeded and never throws.
//
// Deliberately no `@/` value imports: scripts/change-alerts-parity.mjs loads this file with plain
// node (type stripping). ON_SCHEDULE_STATUSES equals board/statusOptions BOARD_ACTIVE_STATUSES —
// asserted in changeAlerts.selfcheck.ts.
import type { D1Database } from "@cloudflare/workers-types";

export const ON_SCHEDULE_STATUSES: ReadonlySet<string> = new Set(["not_started", "in_production", "done", "loading"]);
export const SUMMARY_MAX = 140;
export const LINES_BOL_PREFIX = "Lines changed: ";
export const SHIP_TO_KEYS = [
  "ship_to_company", "ship_to_attention", "ship_to_street", "ship_to_street2",
  "ship_to_city", "ship_to_state", "ship_to_zip",
] as const;

export type AlertKind = "lines" | "bol";
export type AlertSource =
  | "order_edit" | "qb_review" | "legacy_jobs" | "ship_date_sync" | "load_times_sync" | "shipment_edit"
  // chg-03: the per-load / quick-edit BOL writers (all `bol`, v2-only — no legacy mirror needed).
  | "load_carrier_edit" | "load_time_edit" | "load_shipday_edit" | "board_ship_date";

export type LineSnap = {
  id?: string | null;
  part_number: string | null;
  description: string | null;
  quantity: number | string | null;
  dimensions: string | null;
  density: string | null;
};

type LineField = "quantity" | "dimensions" | "density" | "description" | "part_number";
const LINE_FIELDS: LineField[] = ["quantity", "dimensions", "density", "description", "part_number"];

export interface LineBrief {
  label: string;
  part_number: string;
  description: string;
  quantity: number;
  dimensions: string;
  density: string;
}
export interface LineChange {
  label: string;
  fields: Partial<Record<LineField, [string | number, string | number]>>;
}
export interface LinesDiff {
  added: LineBrief[];
  removed: LineBrief[];
  changed: LineChange[];
}

// Value normalising: trim + collapse inner whitespace; null/undefined == "". Quantity is numeric.
export const normText = (v: unknown): string => String(v ?? "").trim().replace(/\s+/g, " ");
export const normQty = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
// Matching key — exactly lib/lineItems.ts replaceLineItemsPreservingIds (trim only), so the diff
// pairs lines the same way the writer does.
const matchKey = (v: unknown): string => String(v ?? "").trim();

function brief(l: LineSnap): LineBrief {
  const b = {
    part_number: normText(l.part_number),
    description: normText(l.description),
    quantity: normQty(l.quantity),
    dimensions: normText(l.dimensions),
    density: normText(l.density),
  };
  return { label: b.dimensions || b.description || b.part_number, ...b };
}

export function diffLines(before: LineSnap[], after: LineSnap[]): LinesDiff | null {
  const prev = Array.isArray(before) ? before : [];
  const next = Array.isArray(after) ? after : [];
  const prevIds = new Set(prev.map((r) => (r.id ? String(r.id) : "")).filter(Boolean));
  const used = new Set<number>(); // indexes into prev
  const assigned: (number | null)[] = next.map(() => null);

  // (a) id match — only ids that belong to this job's existing lines.
  next.forEach((li, i) => {
    const id = li && li.id ? String(li.id) : "";
    if (!id || !prevIds.has(id)) return;
    const j = prev.findIndex((r, k) => !used.has(k) && String(r.id ?? "") === id);
    if (j >= 0) { used.add(j); assigned[i] = j; }
  });
  // (b) part_number + dimensions fallback for everything still unassigned.
  next.forEach((li, i) => {
    if (assigned[i] != null) return;
    const pn = matchKey(li?.part_number);
    const dim = matchKey(li?.dimensions);
    const j = prev.findIndex((r, k) => !used.has(k) && matchKey(r.part_number) === pn && matchKey(r.dimensions) === dim);
    if (j >= 0) { used.add(j); assigned[i] = j; }
  });

  const added: LineBrief[] = [];
  const changed: LineChange[] = [];
  next.forEach((li, i) => {
    const a = brief(li ?? ({} as LineSnap));
    const j = assigned[i];
    if (j == null) { added.push(a); return; }
    const b = brief(prev[j]);
    const fields: LineChange["fields"] = {};
    for (const f of LINE_FIELDS) {
      if (a[f] !== b[f]) fields[f] = [b[f], a[f]];
    }
    if (Object.keys(fields).length) changed.push({ label: a.label || b.label, fields });
  });
  const removed = prev.filter((_, k) => !used.has(k)).map(brief);

  if (!added.length && !removed.length && !changed.length) return null;
  return { added, removed, changed };
}

const dash = (v: string | number) => (v === "" ? "—" : String(v));

function changeParts(c: LineChange): string[] {
  const out: string[] = [];
  const f = c.fields;
  if (f.dimensions) out.push(`Dims ${dash(f.dimensions[0])} → ${dash(f.dimensions[1])}`);
  if (f.quantity) out.push(`Qty ${f.quantity[0]} → ${f.quantity[1]} on ${c.label}`);
  if (f.density) out.push(`Density ${dash(f.density[0])} → ${dash(f.density[1])} on ${c.label}`);
  if (f.part_number) out.push(`Part # ${dash(f.part_number[0])} → ${dash(f.part_number[1])} on ${c.label}`);
  if (f.description) out.push(`Description changed on ${c.label}`);
  return out;
}

/** Joins parts with "; " under `max` characters (prefix included), ending "; +N more" when cut. */
export function joinCapped(parts: string[], prefix = "", max = SUMMARY_MAX): string {
  const full = prefix + parts.join("; ");
  if (full.length <= max) return full;
  for (let k = parts.length - 1; k >= 1; k--) {
    const s = `${prefix}${parts.slice(0, k).join("; ")}; +${parts.length - k} more`;
    if (s.length <= max) return s;
  }
  // Even one part doesn't fit beside "; +N more": hard-cut the first part.
  const tail = parts.length > 1 ? `; +${parts.length - 1} more` : "";
  const room = max - prefix.length - tail.length - 1;
  return `${prefix}${parts[0].slice(0, Math.max(room, 0))}…${tail}`;
}

export function summarizeLines(diff: LinesDiff, prefix = ""): string {
  const parts: string[] = [];
  for (const c of diff.changed) parts.push(...changeParts(c));
  for (const a of diff.added) parts.push(`+1 line (${a.label || "blank"} ×${a.quantity})`);
  for (const r of diff.removed) parts.push(`−1 line (${r.label || "blank"})`);
  return joinCapped(parts, prefix);
}

export interface ShippingChanges {
  pickup?: [boolean, boolean]; // ord-pickup-01: [before, after] is-customer-pickup
  carrier?: [string, string];
  address?: { from: Record<string, string>; to: Record<string, string> };
  load_count?: [number, number];
}

const normLoads = (v: unknown): number => Math.max(Number(v) || 1, 1);

/**
 * Carrier / ship-to / load-count changes between `before` (the stored job row) and `after`.
 * Only keys present in `after` are compared (a partial payload never reads as a change).
 * Trailer # is deliberately not a field here (Steve: it only appears on the digital copies).
 */
export function diffShipping(before: Record<string, unknown>, after: Record<string, unknown>): ShippingChanges | null {
  const out: ShippingChanges = {};
  // ord-pickup-01: the customer-pickup flag (jobs.method), compared only when the payload carries it.
  if ("method" in after) {
    const wasPickup = normText(before.method).toLowerCase() === "customer pickup";
    const isPickup = normText(after.method).toLowerCase() === "customer pickup";
    if (wasPickup !== isPickup) out.pickup = [wasPickup, isPickup];
  }
  if ("carrier" in after && normText(before.carrier) !== normText(after.carrier)) {
    out.carrier = [normText(before.carrier), normText(after.carrier)];
  }
  const addrKeys = SHIP_TO_KEYS.filter((k) => k in after && normText(before[k]) !== normText(after[k]));
  if (addrKeys.length) {
    const from: Record<string, string> = {};
    const to: Record<string, string> = {};
    for (const k of addrKeys) { from[k] = normText(before[k]); to[k] = normText(after[k]); }
    out.address = { from, to };
  }
  if ("load_count" in after && normLoads(before.load_count) !== normLoads(after.load_count)) {
    out.load_count = [normLoads(before.load_count), normLoads(after.load_count)];
  }
  return Object.keys(out).length ? out : null;
}

export function summarizeShipping(changes: ShippingChanges): string {
  const parts: string[] = [];
  if (changes.pickup) parts.push(changes.pickup[1] ? "Now customer pickup" : "No longer customer pickup"); // ord-pickup-01: first — matters most to the dock
  if (changes.carrier) parts.push(`Carrier ${dash(changes.carrier[0])} → ${dash(changes.carrier[1])}`);
  if (changes.address) parts.push("Ship-to address changed");
  if (changes.load_count) parts.push(`Loads ${changes.load_count[0]} → ${changes.load_count[1]}`);
  return joinCapped(parts);
}

/** "L01" — the per-load tag used in bol alert summaries. */
export const loadTag = (n: number | null | undefined): string => `L${String(Number(n) || 0).padStart(2, "0")}`;

// ── chg-03: per-load BOL change summaries (labels arrive pre-formatted; blank → "—") ──────────────
// The load tag leads ("Carrier (L02) …"), per the chg-03 spec; chg-01's sync summaries keep theirs.

/** "Carrier (L02) Seal Express → XPanda Truck" */
export function summarizeLoadCarrier(load: number, from: string | null | undefined, to: string | null | undefined): string {
  return `Carrier (${loadTag(load)}) ${dash(normText(from))} → ${dash(normText(to))}`;
}

/**
 * One load's schedule edit (job_load_times): "Ship day (L03) Thurs 12/10 → Fri 12/11",
 * "Delivery time (L01) 8:00 AM → 10:00 AM", or both joined with "; " (one alert per load).
 */
export function summarizeLoadSchedule(
  load: number,
  day: [string | null | undefined, string | null | undefined] | null,
  time: [string | null | undefined, string | null | undefined] | null,
): string {
  const parts: string[] = [];
  const tag = `(${loadTag(load)}) `;
  if (day) parts.push(`Ship day ${tag}${dash(normText(day[0]))} → ${dash(normText(day[1]))}`);
  if (time) parts.push(`Delivery time ${day ? "" : tag}${dash(normText(time[0]))} → ${dash(normText(time[1]))}`);
  return joinCapped(parts);
}

/** Whole-order ship date from the board quick edit: "Ship date Thurs 12/10 → Fri 12/11" */
export function summarizeShipDate(from: string | null | undefined, to: string | null | undefined): string {
  return `Ship date ${dash(normText(from))} → ${dash(normText(to))}`;
}

export function isOnSchedule(job: { status?: string | null; archived_at?: string | null } | null | undefined): boolean {
  if (!job) return false;
  return !job.archived_at && ON_SCHEDULE_STATUSES.has(String(job.status ?? ""));
}

// ── D1 ──────────────────────────────────────────────────────────────────────────────────────

export async function jobHasBols(db: D1Database, jobId: string): Promise<boolean> {
  const r = await db.prepare("SELECT 1 AS x FROM bols WHERE job_id = ? LIMIT 1").bind(jobId).first();
  return !!r;
}

export async function readLineSnaps(db: D1Database, jobId: string): Promise<LineSnap[]> {
  const { results } = await db
    .prepare("SELECT id, part_number, description, quantity, dimensions, density FROM job_line_items WHERE job_id = ? ORDER BY sort_order ASC")
    .bind(jobId)
    .all<LineSnap>();
  return results ?? [];
}

export interface AlertInput {
  job_id: string;
  kind: AlertKind;
  source: AlertSource;
  load_number?: number | null;
  summary: string;
  detail?: unknown;
  created_by?: string | null;
}

/** Best-effort insert of alert rows. Never throws. */
export async function recordAlerts(db: D1Database, rows: AlertInput[]): Promise<number> {
  if (!rows.length) return 0;
  try {
    await db.batch(rows.map((r) =>
      db.prepare(
        `INSERT INTO order_change_alerts (id, job_id, kind, source, load_number, summary, detail_json, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(), r.job_id, r.kind, r.source, r.load_number ?? null,
        r.summary, r.detail === undefined ? null : JSON.stringify(r.detail), r.created_by ?? null,
      )
    ));
    return rows.length;
  } catch (e: any) {
    console.error("change-alerts: record failed:", String(e?.message || e));
    return 0;
  }
}

/**
 * chg-03: `bol` alerts for the per-load / quick-edit writers (load carriers, load times, board ship
 * date). Writes only when the job is on the schedule and has at least one BOL; the caller passes only
 * values that really changed (one row per load). Call AFTER the save. Best-effort: never throws.
 */
export async function recordBolChangeAlerts(
  db: D1Database,
  jobId: string,
  source: AlertSource,
  createdBy: string | null,
  rows: { load_number: number | null; summary: string; detail?: unknown }[],
): Promise<number> {
  if (!rows.length) return 0;
  try {
    const job = await db.prepare("SELECT status, archived_at FROM jobs WHERE id = ?").bind(jobId)
      .first<{ status: string | null; archived_at: string | null }>();
    if (!isOnSchedule(job)) return 0;
    if (!(await jobHasBols(db, jobId))) return 0;
    return await recordAlerts(db, rows.map((r) => ({
      job_id: jobId, kind: "bol" as const, source, load_number: r.load_number,
      summary: r.summary, detail: r.detail, created_by: createdBy,
    })));
  } catch (e: any) {
    console.error("change-alerts: bol hook failed:", String(e?.message || e));
    return 0;
  }
}

/**
 * The order-edit hook shared by the orders PUT, QB apply and the shipments PUT. Call AFTER the save
 * succeeded. `job` is the post-save status/archived_at. `beforeLines` null = lines weren't edited (or
 * the pre-read failed). `shipping` null = no carrier/address/load-count check for this source.
 * Best-effort: never throws.
 */
export async function recordOrderChangeAlerts(
  db: D1Database,
  input: {
    jobId: string;
    job: { status?: string | null; archived_at?: string | null };
    source: AlertSource;
    createdBy: string | null;
    beforeLines?: LineSnap[] | null;
    afterLines?: LineSnap[] | null;
    shipping?: { before: Record<string, unknown>; after: Record<string, unknown> } | null;
  },
): Promise<number> {
  try {
    if (!isOnSchedule(input.job)) return 0;
    const lines = input.beforeLines && input.afterLines ? diffLines(input.beforeLines, input.afterLines) : null;
    const ship = input.shipping ? diffShipping(input.shipping.before, input.shipping.after) : null;
    if (!lines && !ship) return 0;
    const rows: AlertInput[] = [];
    const base = { job_id: input.jobId, source: input.source, created_by: input.createdBy };
    if (lines) rows.push({ ...base, kind: "lines", summary: summarizeLines(lines), detail: { lines } });
    const hasBols = await jobHasBols(db, input.jobId);
    if (hasBols && lines) rows.push({ ...base, kind: "bol", summary: summarizeLines(lines, LINES_BOL_PREFIX), detail: { lines } });
    if (hasBols && ship) rows.push({ ...base, kind: "bol", summary: summarizeShipping(ship), detail: { shipping: ship } });
    return await recordAlerts(db, rows);
  } catch (e: any) {
    console.error("change-alerts: order hook failed:", String(e?.message || e));
    return 0;
  }
}
