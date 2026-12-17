// src/app/api/production/coa/route.ts  →  GET /v2/api/production/coa?lot_id=…
// coa-01: the supplier COA pages on file for one bead lot, newest first. Gated production.log (view)
// by the general /v2/api/production middleware prefix.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";

export async function GET(request: NextRequest) {
  const lotId = new URL(request.url).searchParams.get("lot_id") || "";
  if (!lotId) return NextResponse.json({ ok: false, error: "lot_id is required." }, { status: 400 });
  try {
    const { DB } = await getEnv();
    const rows = await DB.prepare(
      `SELECT f.id AS file_id, f.filename, f.delivery_no, f.po_no, l.page_no, l.bags, l.pentane_pct, l.moisture_pct,
              f.uploaded_by, f.created_at
       FROM production_coa_lines l JOIN production_coa_files f ON f.id = l.file_id
       WHERE l.lot_id = ?
       ORDER BY f.created_at DESC, f.id, l.page_no`
    ).bind(lotId).all();
    return NextResponse.json({ ok: true, coas: rows.results ?? [] });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
