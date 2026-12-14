// src/app/api/logistics/price-flag/recheck/route.ts  →  POST /v2/api/logistics/price-flag/recheck
// pflag-01: recompute price flags over the whole stored freight_invoice_lines history (backfill +
// "Recheck prices" button). Gated by middleware's /v2/api/logistics -> logistics.dashboard rule.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { recomputePriceFlags } from "@/lib/logistics/priceFlag";

export async function POST() {
  try {
    const { DB } = await getEnv();
    const result = await recomputePriceFlags(DB);
    return NextResponse.json({ ok: true, ...result });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
