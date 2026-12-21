// src/app/api/cutting/hc-counts/[id]/void/route.ts  →  POST /v2/api/cutting/hc-counts/:id/void (hc-01)
// Undo a floor count: the operator who saved it within 15 minutes, or a cutting manager any time
// (canUndo, same rule as inv-02 deductions). 404 not_found, 409 already_undone, 403 undo_expired /
// undo_not_allowed. In the same batch hc_slots.on_hand goes back to the newest remaining live count
// (left as is when none is left), so the slots keep matching the latest count.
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
      `SELECT id, count_date, shift, holed_8, holed_10, blanks, operator_id, created_at, voided_at FROM hc_counts WHERE id = ?`
    ).bind(id).first<{
      id: string; count_date: string; shift: string; holed_8: number; holed_10: number; blanks: number;
      operator_id: string; created_at: string; voided_at: string | null;
    }>();
    if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    if (row.voided_at) return NextResponse.json({ ok: false, error: "already_undone" }, { status: 409 });
    if (!canUndo(row, { id: actorId, isManager })) {
      const own = row.operator_id === actorId;
      return NextResponse.json({ ok: false, error: own ? "undo_expired" : "undo_not_allowed" }, { status: 403 });
    }

    const ts = new Date().toISOString().replace("T", " ").slice(0, 23);
    const newest = (col: "holed_8" | "holed_10") =>
      `UPDATE hc_slots SET on_hand = (SELECT ${col} FROM hc_counts WHERE voided_at IS NULL ORDER BY created_at DESC LIMIT 1), updated_at = ?
        WHERE slot_key = ? AND EXISTS (SELECT 1 FROM hc_counts WHERE voided_at IS NULL)`;
    const results = await DB.batch([
      DB.prepare(`UPDATE hc_counts SET voided_at = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL`).bind(ts, actorId, id),
      DB.prepare(newest("holed_8")).bind(ts, "8_hole"),
      DB.prepare(newest("holed_10")).bind(ts, "10_hole"),
    ]);
    if (!results[0].meta.changes) return NextResponse.json({ ok: false, error: "already_undone" }, { status: 409 });

    await logActivity(
      DB, "update", "hc_count", id,
      `${actorName || actorId} undid the Hole Cutter floor count for ${row.shift} shift ${row.count_date} ` +
        `(8-hole ${row.holed_8} · 10-hole ${row.holed_10} · blanks ${row.blanks})`,
      { count_date: row.count_date, shift: row.shift, by_manager: isManager && row.operator_id !== actorId },
      actorId
    );

    return NextResponse.json({ ok: true, voided_at: ts });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
