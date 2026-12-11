// src/app/api/chat/admin/reports/route.ts  →  GET /v2/api/chat/admin/reports?status=open|resolved|all (chat-02)
// Real admin only. Each report joined to its message (message: null once the message is purged). Newest first.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { requireRealAdmin } from "@/lib/admin/guard";

const MAX_ROWS = 500;

export async function GET(request: NextRequest) {
  const denied = requireRealAdmin(request);
  if (denied) return denied;
  const { DB } = await getEnv();
  try {
    const status = request.nextUrl.searchParams.get("status") ?? "open";
    if (!["open", "resolved", "all"].includes(status)) {
      return NextResponse.json({ ok: false, error: "status must be open, resolved or all." }, { status: 400 });
    }
    const filter =
      status === "open" ? "WHERE rp.resolved_at IS NULL" : status === "resolved" ? "WHERE rp.resolved_at IS NOT NULL" : "";
    const r = await DB.prepare(
      `SELECT rp.id, rp.message_id, rp.reporter_id, rp.reporter_name, rp.reason, rp.created_at,
              rp.resolved_at, rp.resolved_by_name,
              m.id AS m_id, m.body AS m_body, m.author_id AS m_author_id, m.author_name AS m_author_name,
              m.channel_id AS m_channel_id, c.name AS m_channel_name, m.created_at AS m_created_at,
              m.hidden_at AS m_hidden_at, m.hidden_by_name AS m_hidden_by_name
         FROM chat_reports rp
         LEFT JOIN chat_messages m ON m.id = rp.message_id
         LEFT JOIN chat_channels c ON c.id = m.channel_id
        ${filter}
        ORDER BY rp.created_at DESC, rp.id DESC
        LIMIT ?`
    ).bind(MAX_ROWS).all<any>();
    const reports = (r.results ?? []).map((x) => ({
      id: x.id,
      message_id: x.message_id,
      reporter_id: x.reporter_id,
      reporter_name: x.reporter_name,
      reason: x.reason,
      created_at: x.created_at,
      resolved_at: x.resolved_at,
      resolved_by_name: x.resolved_by_name,
      message: x.m_id
        ? {
            id: x.m_id,
            body: x.m_body,
            author_id: x.m_author_id,
            author_name: x.m_author_name,
            channel_id: x.m_channel_id,
            channel_name: x.m_channel_name,
            created_at: x.m_created_at,
            hidden: !!x.m_hidden_at,
            hidden_at: x.m_hidden_at,
            hidden_by_name: x.m_hidden_by_name,
          }
        : null,
    }));
    return NextResponse.json({ ok: true, reports });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
