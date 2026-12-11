// src/app/api/cutting/chunk-session/tally/route.ts  →  POST /v2/api/cutting/chunk-session/tally
// cc-tally-01: the Cross Cutter operator's live "Tally" tap (+1) / undo (−1) on their own open cc run.
// Advisory only: the tally lives on the run's chunk_sessions row (every Start begins at 0) and never
// touches qty_done or cc_block_ids — the block IDs entered at Stop/Complete stay the official count.
// Body: { delta: 1 | -1 }. The run is found from X-User-Id (never from the body); clamped at 0 in SQL
// (no read-modify-write). No activity_log row per tap — Stop/Complete record the tally instead.
// Returns { ok:true, ref_id, tally }. Errors: 401 Unauthorized, 400 invalid_delta,
// 404 no_open_session, 500 { ok:false, error:"Server error.", detail }.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";

export async function POST(request: NextRequest) {
  const { DB } = await getEnv();
  try {
    const operatorId = request.headers.get("X-User-Id") || "";
    if (!operatorId) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    let body: any = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const delta = body?.delta;
    if (delta !== 1 && delta !== -1) {
      return NextResponse.json({ ok: false, error: "invalid_delta" }, { status: 400 });
    }

    const session = await DB.prepare(
      `SELECT id, ref_id, tally FROM chunk_sessions
       WHERE operator_id = ? AND board = 'cc' AND status = 'open' LIMIT 1`
    ).bind(operatorId).first<{ id: string; ref_id: string; tally: number }>();
    if (!session) {
      return NextResponse.json({ ok: false, error: "no_open_session" }, { status: 404 });
    }

    await DB.prepare(
      `UPDATE chunk_sessions SET tally = MAX(0, tally + ?) WHERE id = ? AND status = 'open'`
    ).bind(delta, session.id).run();

    const row = await DB.prepare(`SELECT tally FROM chunk_sessions WHERE id = ?`)
      .bind(session.id)
      .first<{ tally: number }>();

    return NextResponse.json({ ok: true, ref_id: session.ref_id, tally: Number(row?.tally ?? 0) });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
