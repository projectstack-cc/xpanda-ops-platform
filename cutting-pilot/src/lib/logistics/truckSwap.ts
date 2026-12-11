// ts-01: swap trucks — pure helpers shared by POST /v2/api/bols/swap-loads and the Load Builder (ts-02).
// Framework-free: no D1, no Next imports (the client bundle imports this too).
import type { PackPlan } from "@/lib/packEngine";

/** Columns that carry a truck's freight. Everything else on a BOL belongs to the load slot. */
export const SWAP_BOL_FIELDS = ["commodity_description", "package_qty", "handling_unit_qty", "weight", "load_manifest"] as const;
export type SwapBolField = (typeof SWAP_BOL_FIELDS)[number];

export interface SwapBolRow {
  id: string;
  bol_number: string | null;
  commodity_description: string | null;
  package_qty: string | null;
  handling_unit_qty: string | null;
  weight: string | null;
  load_manifest: string | null;
  render_overrides: string | null;
}

export interface SwapBolPatch {
  id: string;
  values: Record<SwapBolField, string | null>;
  render_overrides: string | null;
}

/** New plan with trailers a and b (0-based) traded. Everything else on the plan is kept as-is.
 *  Throws RangeError when a === b or either index is out of range. Never mutates `plan`. */
export function swapTrailers(plan: PackPlan, a: number, b: number): PackPlan {
  const n = plan.trailers.length;
  const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < n;
  if (!valid(a) || !valid(b)) throw new RangeError(`Truck index out of range (have ${n}): ${a}, ${b}`);
  if (a === b) throw new RangeError("Pick two different trucks.");
  const trailers = plan.trailers.slice();
  trailers[a] = plan.trailers[b];
  trailers[b] = plan.trailers[a];
  return { ...plan, trailers };
}

function parseObject(raw: string | null): Record<string, unknown> {
  if (raw == null || raw === "") return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `target`'s render_overrides with its zoneColumns replaced by `source`'s (removed when `source`
 *  has none). Other keys on `target` are kept. Malformed / non-object JSON counts as {}.
 *  Returns null when the result is an empty object. */
export function moveZoneColumns(target: string | null, source: string | null): string | null {
  const out = { ...parseObject(target) };
  const src = parseObject(source);
  if (Object.prototype.hasOwnProperty.call(src, "zoneColumns") && src.zoneColumns !== undefined) {
    out.zoneColumns = src.zoneColumns;
  } else {
    delete out.zoneColumns;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

function freight(row: SwapBolRow): Record<SwapBolField, string | null> {
  const values = {} as Record<SwapBolField, string | null>;
  for (const f of SWAP_BOL_FIELDS) values[f] = row[f] ?? null;
  return values;
}

/** The two writes for a swap: a gets b's freight, b gets a's. Pure. */
export function buildBolSwap(a: SwapBolRow, b: SwapBolRow): [SwapBolPatch, SwapBolPatch] {
  return [
    { id: a.id, values: freight(b), render_overrides: moveZoneColumns(a.render_overrides, b.render_overrides) },
    { id: b.id, values: freight(a), render_overrides: moveZoneColumns(b.render_overrides, a.render_overrides) },
  ];
}

/** Validates the POST body. Loads are positive integers and must differ; job_id must be a non-empty string. */
export function parseSwapRequest(body: unknown):
  | { ok: true; jobId: string; loadA: number; loadB: number }
  | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Body must be a JSON object." };
  const b = body as Record<string, unknown>;
  const jobId = typeof b.job_id === "string" ? b.job_id.trim() : "";
  if (!jobId) return { ok: false, error: "job_id is required." };
  const toLoad = (v: unknown) => (v === null || v === "" || typeof v === "boolean" ? NaN : Number(v));
  const loadA = toLoad(b.load_a);
  const loadB = toLoad(b.load_b);
  if (!Number.isInteger(loadA) || loadA < 1 || !Number.isInteger(loadB) || loadB < 1) {
    return { ok: false, error: "load_a and load_b must be whole numbers of 1 or more." };
  }
  if (loadA === loadB) return { ok: false, error: "Pick two different trucks." };
  return { ok: true, jobId, loadA, loadB };
}
