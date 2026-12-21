// src/app/api/cutting/chunk-session/stop/route.ts  →  POST /v2/api/cutting/chunk-session/stop
// Closes the caller's own open chunk_session and records the reported counts.
// cc (cc-blocks-01): { block_ids: string[] } — the IDs ("MM/DD-XX") of the blocks used this run;
//   missing = [] (0 blocks this run is allowed). The count is derived server-side (= ids.length);
//   qty_done_delta is IGNORED for cc from cc-blocks-01 on. Errors: 400 invalid_block_id { invalid },
//   400 duplicate_in_request { duplicates }, 409 duplicate_block_id { duplicates } (already recorded
//   on this assignment). One DB.batch: close session, qty_done += n, one cc_block_ids row per ID.
// hc: { holed_delta, on_hand } (on_hand is an absolute physical count) — unchanged.
// cc-tally-01: the run's advisory tally is recorded in the cc activity detail only (counts unchanged).
// inv-02: cc no longer takes block IDs. Stop only closes the run; qty_done comes from block deductions
//   (POST /v2/api/cutting/block-deductions). A `block_ids` in the body (an older tablet) is ignored,
//   and nothing is written to cc_block_ids (kept for history).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";

function nonNegInt(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

export async function POST(request: NextRequest) {
  const { DB } = await getEnv();
  try {
    const body = await request.json();

    const operatorId = request.headers.get("X-User-Id") || "";
    if (!operatorId) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const session = await DB.prepare(
      `SELECT id, board, ref_id, operator_name, tally FROM chunk_sessions
       WHERE operator_id = ? AND status = 'open' LIMIT 1`
    ).bind(operatorId).first<{
      id: string;
      board: string;
      ref_id: string;
      operator_name: string;
      tally: number | null;
    }>();

    if (!session) {
      return NextResponse.json({ ok: false, error: "No open session." }, { status: 404 });
    }

    const now = new Date().toISOString().replace("T", " ").slice(0, 19);

    const stmts: ReturnType<typeof DB.prepare>[] = [
      DB.prepare(
        `UPDATE chunk_sessions SET status = 'closed', ended_at = ? WHERE id = ?`
      ).bind(now, session.id),
    ];

    // inv-02: blocks deducted so far on this assignment (activity detail only).
    let deducted = 0;
    if (session.board === "cc") {
      const c = await DB.prepare(
        `SELECT COUNT(*) AS n FROM block_deductions WHERE assignment_id = ? AND voided_at IS NULL`
      ).bind(session.ref_id).first<{ n: number }>();
      deducted = Number(c?.n ?? 0);
    } else {
      const holedDelta = nonNegInt(body?.holed_delta);
      const onHand = nonNegInt(body?.on_hand);
      stmts.push(
        DB.prepare(
          `UPDATE hc_slots SET total_holed = total_holed + ?, on_hand = ?, updated_at = ?
           WHERE slot_key = ?`
        ).bind(holedDelta, onHand, now, session.ref_id)
      );
    }

    await DB.batch(stmts);

    await DB.prepare(
      `INSERT INTO activity_log
         (id, timestamp, action, entity_type, entity_id, summary, detail, user_id, created_at)
       VALUES (?, ?, 'update', 'chunk_session', ?, ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      now,
      session.id,
      session.board === "cc"
        ? `${session.operator_name} stopped Cross Cutter (${session.ref_id}) — ${deducted} blocks deducted so far`
        : `${session.operator_name} stopped Hole Cutter (${session.ref_id})`,
      JSON.stringify(
        session.board === "cc"
          ? { board: session.board, ref_id: session.ref_id, deducted, tally: Number(session.tally ?? 0) }
          : { board: session.board, ref_id: session.ref_id, body }
      ),
      operatorId,
      now
    ).run();

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
