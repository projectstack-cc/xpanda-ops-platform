// src/app/api/logistics/rate-estimate/route.ts  →  GET /v2/api/logistics/rate-estimate?jobId=...
// rate-01: estimated Seal Express freight per load for the /v2/logistics drill-down.
// Freight cost is sensitive: middleware's /v2/api/logistics -> logistics.dashboard rule gates this
// (the same audience as Invoice Analytics). Never call it from Carrier View or the dock tablets.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { estimateJobRates } from "@/lib/logistics/rateEstimate";

export async function GET(req: Request) {
  try {
    const jobId = new URL(req.url).searchParams.get("jobId")?.trim();
    if (!jobId) return NextResponse.json({ ok: false, error: "Missing jobId." }, { status: 400 });
    const { DB } = await getEnv();
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }); // YYYY-MM-DD
    const rates = await estimateJobRates(DB, jobId, today);
    if (!rates) return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });
    return NextResponse.json({ ok: true, ...rates });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
