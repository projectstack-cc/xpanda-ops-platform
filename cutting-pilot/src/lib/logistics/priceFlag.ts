// src/lib/logistics/priceFlag.ts
// pflag-01: out-of-range freight price flag (scope: claude/price-flag-scope.md).
// Pure evaluation + the D1 recompute that stores the result on freight_invoice_lines.
// "Normal" = median of the same 5-digit ZIP's clean history within ±180 days of the line's ship
// date (≥2 samples); otherwise a Theil–Sen price-by-distance line fitted on all clean history.
// Only `matched` single-destination lines with miles are ever evaluated.
import type { D1Database } from "@cloudflare/workers-types";

export type PriceFlag = "over" | "under";
export type FlagBasis = "zip" | "distance";
export type FlagReason = "detention" | "accessorial" | "billing_error" | "ok";

export const FLAG_REASONS: FlagReason[] = ["detention", "accessorial", "billing_error", "ok"];
export const FLAG_REASON_LABEL: Record<FlagReason, string> = {
  detention: "Detention",
  accessorial: "Accessorial fee",
  billing_error: "Billing error",
  ok: "Approved / OK",
};

// Tuned against Jul–Oct 2026 Seal Express history (see scope doc). Same-ZIP prices drift only a
// few % with fuel, so a tight band works; the distance curve is ±25% lane-to-lane, so it's wider.
export const ZIP_MIN_DOLLARS = 100;
export const ZIP_MIN_PCT = 0.1;
export const DIST_MIN_DOLLARS = 250;
export const DIST_MIN_PCT = 0.3;
export const ZIP_WINDOW_DAYS = 180;
export const MIN_ZIP_SAMPLES = 2;
export const MIN_CURVE_POINTS = 10;
const MAX_CURVE_POINTS = 600; // Theil–Sen is O(n²) — fit on the most recent 600 clean lines
const CONFIRMED_BAD: ReadonlySet<string> = new Set(["detention", "accessorial", "billing_error"]);

// SQL predicate for "this line's price is trustworthy for averages/comparisons" (pflag-03).
// Spend totals must NOT use this — flagged money was still really paid.
export const PRICE_CLEAN_SQL = "(price_flag IS NULL OR flag_reason = 'ok')";

export interface PriceRow {
  id: string;
  zip: string | null;
  date: string | null; // ship_date, falling back to invoice_date
  amount: number;
  miles: number;
  reason: string | null;
}

export interface PriceEval {
  flag: PriceFlag | null;
  expected: number | null;
  basis: FlagBasis | null;
}

export function zip5(zip: string | null | undefined): string | null {
  const m = (zip ?? "").match(/\d{5}/);
  return m ? m[0] : null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function dayNum(d: string | null): number | null {
  if (!d) return null;
  const t = Date.parse(d.slice(0, 10) + "T00:00:00Z");
  return Number.isFinite(t) ? Math.round(t / 86_400_000) : null;
}

// Theil–Sen: median of pairwise slopes (pairs < 5 mi apart skipped), then median intercept.
export function fitCurve(points: { miles: number; amount: number }[]): { a: number; b: number } | null {
  if (points.length < MIN_CURVE_POINTS) return null;
  const pts = points.slice(-MAX_CURVE_POINTS);
  const slopes: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j].miles - pts[i].miles;
      if (Math.abs(dx) < 5) continue;
      slopes.push((pts[j].amount - pts[i].amount) / dx);
    }
  }
  if (!slopes.length) return null;
  const b = median(slopes);
  const a = median(pts.map((p) => p.amount - b * p.miles));
  return { a, b };
}

function judge(amount: number, expected: number, minDollars: number, minPct: number): PriceFlag | null {
  if (!(expected > 0)) return null;
  const diff = amount - expected;
  if (Math.abs(diff) >= minDollars && Math.abs(diff) / expected >= minPct) return diff > 0 ? "over" : "under";
  return null;
}

function evaluateOnce(rows: PriceRow[], excluded: Set<string>): Map<string, PriceEval> {
  const clean = rows.filter((r) => !excluded.has(r.id));
  const curve = fitCurve(
    [...clean].sort((x, y) => (dayNum(x.date) ?? 0) - (dayNum(y.date) ?? 0))
  );
  const byZip = new Map<string, PriceRow[]>();
  for (const r of clean) {
    const z = zip5(r.zip);
    if (!z) continue;
    const list = byZip.get(z) ?? [];
    list.push(r);
    byZip.set(z, list);
  }

  const out = new Map<string, PriceEval>();
  for (const r of rows) {
    const z = zip5(r.zip);
    const day = dayNum(r.date);
    const samples = (z ? byZip.get(z) ?? [] : [])
      .filter((s) => s.id !== r.id)
      .filter((s) => {
        if (day == null) return true;
        const sd = dayNum(s.date);
        return sd != null && Math.abs(sd - day) <= ZIP_WINDOW_DAYS;
      })
      .map((s) => s.amount);

    if (samples.length >= MIN_ZIP_SAMPLES) {
      const expected = median(samples);
      out.set(r.id, { flag: judge(r.amount, expected, ZIP_MIN_DOLLARS, ZIP_MIN_PCT), expected, basis: "zip" });
    } else if (curve) {
      const expected = curve.a + curve.b * r.miles;
      out.set(r.id, {
        flag: judge(r.amount, expected, DIST_MIN_DOLLARS, DIST_MIN_PCT),
        expected: expected > 0 ? expected : null,
        basis: expected > 0 ? "distance" : null,
      });
    } else {
      out.set(r.id, { flag: null, expected: null, basis: null });
    }
  }
  return out;
}

// Two passes so an outlier can't pollute the baseline it's compared against: pass 1 excludes
// only user-confirmed bad lines; pass 2 also excludes every pass-1 flag not marked OK.
export function evaluatePriceFlags(rows: PriceRow[]): Map<string, PriceEval> {
  const excluded1 = new Set(rows.filter((r) => r.reason && CONFIRMED_BAD.has(r.reason)).map((r) => r.id));
  const pass1 = evaluateOnce(rows, excluded1);
  const excluded2 = new Set(excluded1);
  for (const r of rows) {
    if (pass1.get(r.id)?.flag && r.reason !== "ok") excluded2.add(r.id);
  }
  return evaluateOnce(rows, excluded2);
}

const round2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);

// Recomputes flags for every stored line and writes only rows whose values changed. Cheap at
// current volume (~100 lines/month). Never touches flag_reason/flag_note/reviewer columns.
export async function recomputePriceFlags(DB: D1Database): Promise<{ checked: number; flagged: number; changed: number }> {
  const res = await DB.prepare(
    `SELECT id, match_status, ship_to_zip, ship_date, invoice_date, amount, miles,
            price_flag, expected_amount, flag_basis, flag_reason
     FROM freight_invoice_lines`
  ).all<{
    id: string;
    match_status: string;
    ship_to_zip: string | null;
    ship_date: string | null;
    invoice_date: string | null;
    amount: number;
    miles: number | null;
    price_flag: string | null;
    expected_amount: number | null;
    flag_basis: string | null;
    flag_reason: string | null;
  }>();
  const all = res.results ?? [];
  const eligible = all.filter((r) => r.match_status === "matched" && r.miles != null && r.miles > 0);
  const evals = evaluatePriceFlags(
    eligible.map((r) => ({
      id: r.id,
      zip: r.ship_to_zip,
      date: r.ship_date || r.invoice_date,
      amount: r.amount,
      miles: r.miles as number,
      reason: r.flag_reason,
    }))
  );

  const stmts = [];
  let flagged = 0;
  for (const r of all) {
    const e = evals.get(r.id) ?? { flag: null, expected: null, basis: null };
    if (e.flag) flagged++;
    const expected = round2(e.expected);
    if (r.price_flag === e.flag && round2(r.expected_amount) === expected && r.flag_basis === e.basis) continue;
    stmts.push(
      DB.prepare(`UPDATE freight_invoice_lines SET price_flag = ?, expected_amount = ?, flag_basis = ? WHERE id = ?`).bind(
        e.flag,
        expected,
        e.basis,
        r.id
      )
    );
  }
  for (let i = 0; i < stmts.length; i += 50) await DB.batch(stmts.slice(i, i + 50));
  return { checked: eligible.length, flagged, changed: stmts.length };
}

// Shape every InvoiceResult line producer attaches as `priceFlag` (null when not flagged).
export interface PriceFlagInfo {
  flag: PriceFlag;
  expected: number | null;
  basis: FlagBasis | null;
  reason: FlagReason | null;
  note: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

export function priceFlagFromRow(r: {
  price_flag?: string | null;
  expected_amount?: number | null;
  flag_basis?: string | null;
  flag_reason?: string | null;
  flag_note?: string | null;
  flag_reviewed_by?: string | null;
  flag_reviewed_at?: string | null;
}): PriceFlagInfo | null {
  if (r.price_flag !== "over" && r.price_flag !== "under") return null;
  return {
    flag: r.price_flag,
    expected: r.expected_amount ?? null,
    basis: (r.flag_basis as FlagBasis) ?? null,
    reason: (r.flag_reason as FlagReason) ?? null,
    note: r.flag_note ?? null,
    reviewedBy: r.flag_reviewed_by ?? null,
    reviewedAt: r.flag_reviewed_at ?? null,
  };
}

export const PRICE_FLAG_COLUMNS =
  "price_flag, expected_amount, flag_basis, flag_reason, flag_note, flag_reviewed_by, flag_reviewed_at";
