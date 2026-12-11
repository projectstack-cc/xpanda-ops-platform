// src/app/api/cutting/block-requests/[id]/decline/route.ts — br-01
//   POST /v2/api/cutting/block-requests/[id]/decline — { reason } (required, 1–200 chars)
// Cross Cutter "Can't do". Conditional pending → declined; 409 not_pending otherwise.
// Gated by /v2/api/cutting → manufacturing.cutting edit. Responder from X-User-* only.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const { DB } = await getEnv();
  try {
    const userId = request.headers.get("X-User-Id") || "";
    const userName = request.headers.get("X-User-Name") || "";
    if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    const { id } = params;

    let body: any = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (!reason || reason.length > 200) {
      return NextResponse.json({ ok: false, error: "reason is required (1–200 characters)." }, { status: 400 });
    }

    const existing = await DB.prepare(`SELECT status, line FROM cc_block_requests WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<{ status: string; line: string }>();
    if (!existing) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });

    const now = new Date().toISOString().replace("T", " ").slice(0, 19);
    const res = await DB.prepare(
      `UPDATE cc_block_requests
          SET status = 'declined', responded_by_id = ?, responded_by_name = ?, responded_at = ?, decline_reason = ?
        WHERE id = ? AND status = 'pending'`
    ).bind(userId, userName, now, reason, id).run();
    if (!res.meta?.changes) {
      const cur = await DB.prepare(`SELECT status FROM cc_block_requests WHERE id = ?`).bind(id).first<{ status: string }>();
      return NextResponse.json({ ok: false, error: "not_pending", status: cur?.status ?? null }, { status: 409 });
    }

    await logActivity(
      DB,
      "block_request.decline",
      "cc_block_request",
      id,
      `${userName} declined ${existing.line} block request — ${reason}`,
      { reason },
      userId
    );

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
