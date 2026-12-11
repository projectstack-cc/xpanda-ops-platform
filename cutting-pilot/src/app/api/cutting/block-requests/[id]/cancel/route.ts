// src/app/api/cutting/block-requests/[id]/cancel/route.ts — br-01
//   POST /v2/api/cutting/block-requests/[id]/cancel
// Only the original requester, or anyone with X-User-Can-Manage-Cutting: 1 (403 otherwise).
// Conditional pending → cancelled; 409 not_pending otherwise. responded_* records who cancelled
// (the line board's 12 h "finished" window keys on responded_at).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const { DB } = await getEnv();
  try {
    const userId = request.headers.get("X-User-Id") || "";
    const userName = request.headers.get("X-User-Name") || "";
    if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    const canManage = request.headers.get("X-User-Can-Manage-Cutting") === "1";
    const { id } = params;

    const existing = await DB.prepare(
      `SELECT status, line, requested_by_id FROM cc_block_requests WHERE id = ? LIMIT 1`
    ).bind(id).first<{ status: string; line: string; requested_by_id: string }>();
    if (!existing) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
    if (existing.requested_by_id !== userId && !canManage) {
      return NextResponse.json({ ok: false, error: "Only the requester or a cutting manager can cancel." }, { status: 403 });
    }

    const now = new Date().toISOString().replace("T", " ").slice(0, 19);
    const res = await DB.prepare(
      `UPDATE cc_block_requests
          SET status = 'cancelled', responded_by_id = ?, responded_by_name = ?, responded_at = ?
        WHERE id = ? AND status = 'pending'`
    ).bind(userId, userName, now, id).run();
    if (!res.meta?.changes) {
      const cur = await DB.prepare(`SELECT status FROM cc_block_requests WHERE id = ?`).bind(id).first<{ status: string }>();
      return NextResponse.json({ ok: false, error: "not_pending", status: cur?.status ?? null }, { status: 409 });
    }

    await logActivity(
      DB,
      "block_request.cancel",
      "cc_block_request",
      id,
      `${userName} cancelled ${existing.line} block request`,
      { by_requester: existing.requested_by_id === userId },
      userId
    );

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
