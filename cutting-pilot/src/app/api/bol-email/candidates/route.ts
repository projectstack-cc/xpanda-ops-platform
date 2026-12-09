// src/app/api/bol-email/candidates/route.ts  ->  GET /v2/api/bol-email/candidates (bem-01)
// Port of legacy handleCandidates (_worker.js/routes/bol-email.js) — same SQL, same response shape.
// Edit-only (requireBolEdit), unlike legacy's view-level GET.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { fetchBolEmailCandidates, nextShippingDateStr, requireBolEdit } from "@/lib/logistics/bolEmail";

export async function GET(request: NextRequest) {
  const denied = requireBolEdit(request);
  if (denied) return denied;

  const { DB } = await getEnv();
  if (!DB) return NextResponse.json({ ok: false, error: "Missing D1 binding" }, { status: 500 });

  const shipDate = await nextShippingDateStr(DB);

  try {
    const candidates = await fetchBolEmailCandidates(DB, shipDate); // home-02: query moved to lib/logistics/bolEmail.ts

    return NextResponse.json({ ok: true, ship_date: shipDate, candidates });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
