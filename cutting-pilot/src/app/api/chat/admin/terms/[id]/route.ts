// src/app/api/chat/admin/terms/[id]/route.ts  →  DELETE /v2/api/chat/admin/terms/:id (chat-02)
// Real admin only. Removes an admin block/allow row; applies on the next send (filter cache key changes).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { requireRealAdmin } from "@/lib/admin/guard";

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  const denied = requireRealAdmin(request);
  if (denied) return denied;
  const { DB } = await getEnv();
  try {
    const row = await DB.prepare(`SELECT id, term, lang, mode FROM chat_filter_terms WHERE id = ?`)
      .bind(params.id)
      .first<{ id: string; term: string; lang: string; mode: string }>();
    if (!row) return NextResponse.json({ ok: false, error: "Term not found." }, { status: 404 });
    await DB.prepare(`DELETE FROM chat_filter_terms WHERE id = ?`).bind(row.id).run();
    const actorId = request.headers.get("X-User-Id") || null;
    const actorName = request.headers.get("X-User-Name") || "";
    await logActivity(
      DB, "chat_filter_term_delete", "chat_filter_term", row.id, `${actorName} removed chat filter term (${row.mode})`,
      { term: row.term, lang: row.lang, mode: row.mode }, actorId
    );
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
