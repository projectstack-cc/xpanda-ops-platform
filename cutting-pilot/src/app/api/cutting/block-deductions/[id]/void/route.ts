// src/app/api/cutting/block-deductions/[id]/void/route.ts  →  POST /v2/api/cutting/block-deductions/:id/void
// inv-02 Undo. The operator who made the deduction, within 15 minutes, or a cutting manager any time.
// Sets voided_*; a cc deduction linked to an assignment takes 1 back off its qty_done (never below 0)
// in the same batch, gated on THIS request's void stamp so two undos can't subtract twice.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { canManageCutting, canUndo } from "@/lib/blockInventory";

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { DB } = await getEnv();
  const actorId = request.headers.get("X-User-Id") || "";
  const actorName = request.headers.get("X-User-Name") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const isManager = canManageCutting(request.headers);

  try {
    const row = await DB.prepare(
      `SELECT id, block_no, block_type, board, assignment_id, operator_id, created_at, voided_at
         FROM block_deductions WHERE id = ?`
    ).bind(id).first<{
      id: string; block_no: string; block_type: string; board: string; assignment_id: string | null;
      operator_id: string; created_at: string; voided_at: string | null;
    }>();
    if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    if (row.voided_at) return NextResponse.json({ ok: false, error: "already_undone" }, { status: 409 });
    if (!canUndo(row, { id: actorId, isManager })) {
      const own = row.operator_id === actorId;
      return NextResponse.json(
        { ok: false, error: own ? "undo_expired" : "undo_not_allowed" },
        { status: 403 }
      );
    }

    // Millisecond stamp: unique per request, so the decrement below only follows this void.
    const ts = new Date().toISOString().replace("T", " ").slice(0, 23);
    const stmts = [
      DB.prepare(
        `UPDATE block_deductions SET voided_at = ?, voided_by = ?, voided_by_name = ?
          WHERE id = ? AND voided_at IS NULL`
      ).bind(ts, actorId, actorName || null, id),
    ];
    if (row.board === "cc" && row.assignment_id) {
      stmts.push(
        DB.prepare(
          `UPDATE cc_assignments SET qty_done = MAX(qty_done - 1, 0)
            WHERE id = ? AND EXISTS (SELECT 1 FROM block_deductions WHERE id = ? AND voided_by = ? AND voided_at = ?)`
        ).bind(row.assignment_id, id, actorId, ts)
      );
    }
    const results = await DB.batch(stmts);
    if (!results[0].meta.changes) return NextResponse.json({ ok: false, error: "already_undone" }, { status: 409 });

    const assignment = row.board === "cc" && row.assignment_id
      ? await DB.prepare(`SELECT id, label, qty_done, target_chunks FROM cc_assignments WHERE id = ?`)
          .bind(row.assignment_id).first<{ id: string; label: string; qty_done: number; target_chunks: number }>()
      : null;

    await logActivity(
      DB, "update", "block_deduction", id,
      `${actorName || actorId} undid the deduction of block ${row.block_no} (${row.block_type}) on ${row.board}` +
        (assignment ? ` → ${assignment.label}` : ""),
      {
        block_no: row.block_no, board: row.board, assignment_id: row.assignment_id,
        qty_done: assignment?.qty_done ?? null, by_manager: isManager && row.operator_id !== actorId,
      },
      actorId
    );

    return NextResponse.json({ ok: true, voided_at: ts, assignment });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
