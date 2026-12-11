// src/app/api/chat/admin/reports/[id]/resolve/route.ts  →  POST /v2/api/chat/admin/reports/:id/resolve (chat-02)
// Real admin only. Sets resolved_at / resolved_by_name. Idempotent (an already-resolved report is left as is).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { requireRealAdmin } from "@/lib/admin/guard";
import { now } from "@/lib/chat/server";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const denied = requireRealAdmin(request);
  if (denied) return denied;
  const { DB } = await getEnv();
  try {
    const actorId = request.headers.get("X-User-Id") || null;
    const actorName = request.headers.get("X-User-Name") || "";
    const rep = await DB.prepare(`SELECT id, message_id, resolved_at, resolved_by_name FROM chat_reports WHERE id = ?`)
      .bind(params.id)
      .first<{ id: string; message_id: string; resolved_at: string | null; resolved_by_name: string | null }>();
    if (!rep) return NextResponse.json({ ok: false, error: "Report not found." }, { status: 404 });
    if (rep.resolved_at) {
      return NextResponse.json({ ok: true, resolved_at: rep.resolved_at, resolved_by_name: rep.resolved_by_name });
    }
    const ts = now();
    await DB.prepare(`UPDATE chat_reports SET resolved_at = ?, resolved_by_name = ? WHERE id = ? AND resolved_at IS NULL`)
      .bind(ts, actorName, rep.id)
      .run();
    await logActivity(
      DB, "chat_report_resolve", "chat_report", rep.id, `${actorName} resolved a chat report`,
      { message_id: rep.message_id }, actorId
    );
    return NextResponse.json({ ok: true, resolved_at: ts, resolved_by_name: actorName });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
