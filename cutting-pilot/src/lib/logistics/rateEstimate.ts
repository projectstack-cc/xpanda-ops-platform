// src/lib/logistics/rateEstimate.ts
// rate-01: estimated Seal Express freight charge per load (scope: claude/rate-estimate-scope.md).
// Same data + rules as the pflag price check (lib/logistics/priceFlag.ts) so the estimate and the
// outlier flag never disagree about what "normal" is:
//   - "zip": median of the 5 most recent price-clean matched invoice lines to the same 5-digit ZIP
//            within 180 days before `asOf` (needs ≥ 2). Typically within ~1% of the real bill.
//   - "distance": Theil–Sen price-by-distance ballpark, rounded to $10. Typically within ~3%, but
//            up to ~18% off on 1 load in 10 — always labelled "ballpark" in the UI.
// Seal Express Dry Van and Flatbed price the same in the invoice history, so they share one model.
import type { D1Database } from "@cloudflare/workers-types";
import { fitCurve, zip5, PRICE_CLEAN_SQL, ZIP_WINDOW_DAYS, MIN_ZIP_SAMPLES } from "./priceFlag";
import { normalizeAddressKey } from "./freightInvoice";
import { readLoadCarriers } from "./loadCarriers";

export const ZIP_RECENT_LOADS = 5;

export interface RateHistoryRow {
  zip: string | null;
  date: string | null; // ship_date, else invoice_date
  amount: number;
  miles: number;
}

export interface RateEstimate {
  amount: number;
  basis: "zip" | "distance";
  samples: number; // zip basis: loads in the median; distance basis: points in the curve
  latest: string | null; // zip basis: newest sample's date
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const day = (d: string | null) => {
  const t = d ? Date.parse(d.slice(0, 10) + "T00:00:00Z") : NaN;
  return Number.isFinite(t) ? Math.round(t / 86_400_000) : null;
};

export function estimateFromHistory(
  history: RateHistoryRow[],
  zip: string | null,
  miles: number | null,
  asOf: string
): RateEstimate | null {
  const z = zip5(zip);
  const asOfDay = day(asOf);
  if (z && asOfDay != null) {
    const recent = history
      .filter((h) => zip5(h.zip) === z)
      .filter((h) => {
        const d = day(h.date);
        return d != null && d <= asOfDay && asOfDay - d <= ZIP_WINDOW_DAYS;
      })
      .sort((a, b) => (day(b.date) ?? 0) - (day(a.date) ?? 0))
      .slice(0, ZIP_RECENT_LOADS);
    if (recent.length >= MIN_ZIP_SAMPLES) {
      return {
        amount: Math.round(median(recent.map((h) => h.amount)) * 100) / 100,
        basis: "zip",
        samples: recent.length,
        latest: recent[0].date ? recent[0].date.slice(0, 10) : null,
      };
    }
  }
  if (miles != null && miles > 0) {
    const pts = [...history].sort((a, b) => (day(a.date) ?? 0) - (day(b.date) ?? 0));
    const curve = fitCurve(pts);
    if (curve) {
      const est = curve.a + curve.b * miles;
      if (est > 0) return { amount: Math.round(est / 10) * 10, basis: "distance", samples: pts.length, latest: null };
    }
  }
  return null;
}

export async function readRateHistory(DB: D1Database): Promise<RateHistoryRow[]> {
  const res = await DB.prepare(
    `SELECT ship_to_zip AS zip, COALESCE(NULLIF(ship_date, ''), invoice_date) AS date, amount, miles
     FROM freight_invoice_lines
     WHERE match_status = 'matched' AND miles > 0 AND ${PRICE_CLEAN_SQL}`
  ).all<RateHistoryRow>();
  return res.results ?? [];
}

export const isSealCarrier = (c: string | null | undefined) => /seal/i.test(c ?? "");

export type LoadRateReason = "not_seal" | "shared_trailer" | "no_data";

export interface LoadRate {
  load_number: number;
  carrier: string | null;
  estimate: RateEstimate | null;
  reason: LoadRateReason | null; // why estimate is null
}

export interface JobRates {
  loads: LoadRate[];
  total: number | null; // sum over estimated loads (null when none)
  allZipBased: boolean; // every estimated load is "zip" basis (total is a solid number, not a ballpark)
}

// null when the job doesn't exist.
export async function estimateJobRates(DB: D1Database, jobId: string, asOf: string): Promise<JobRates | null> {
  const job = await DB.prepare(
    `SELECT ship_to_street, ship_to_city, ship_to_state, ship_to_zip, trailer_group_id FROM jobs WHERE id = ?`
  )
    .bind(jobId)
    .first<{
      ship_to_street: string | null;
      ship_to_city: string | null;
      ship_to_state: string | null;
      ship_to_zip: string | null;
      trailer_group_id: string | null;
    }>();
  const carriers = await readLoadCarriers(DB, jobId);
  if (!job || !carriers) return null;

  let miles: number | null = null;
  if (job.ship_to_zip) {
    const key = normalizeAddressKey(job.ship_to_street ?? "", job.ship_to_city ?? "", job.ship_to_state ?? "", job.ship_to_zip);
    const geo = await DB.prepare(`SELECT miles_from_origin FROM geocode_cache WHERE address_key = ? AND status = 'ok'`)
      .bind(key)
      .first<{ miles_from_origin: number | null }>();
    miles = geo?.miles_from_origin ?? null;
  }

  const overrides = new Map(carriers.carriers.map((c) => [c.load_number, c.carrier]));
  const shared = Boolean(job.trailer_group_id && String(job.trailer_group_id).trim());
  let history: RateHistoryRow[] | null = null;

  const loads: LoadRate[] = [];
  for (let n = 1; n <= carriers.load_count; n++) {
    const o = overrides.get(n);
    const carrier = o && o.trim() ? o : carriers.default_carrier;
    if (!isSealCarrier(carrier)) {
      loads.push({ load_number: n, carrier, estimate: null, reason: "not_seal" });
      continue;
    }
    if (shared) {
      loads.push({ load_number: n, carrier, estimate: null, reason: "shared_trailer" });
      continue;
    }
    history ??= await readRateHistory(DB);
    const estimate = estimateFromHistory(history, job.ship_to_zip, miles, asOf);
    loads.push({ load_number: n, carrier, estimate, reason: estimate ? null : "no_data" });
  }

  const est = loads.filter((l) => l.estimate);
  return {
    loads,
    total: est.length ? Math.round(est.reduce((s, l) => s + (l.estimate as RateEstimate).amount, 0) * 100) / 100 : null,
    allZipBased: est.length > 0 && est.every((l) => l.estimate!.basis === "zip"),
  };
}
