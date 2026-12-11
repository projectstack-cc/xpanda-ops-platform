// src/app/api/chat/messages/[id]/hide/route.ts  →  POST /v2/api/chat/messages/:id/hide (chat-02)
// Author or real Admin only (else 403). Hidden messages leave the channel but stay in the Admin list. Idempotent.
// Gated on `chat` (edit) by middleware.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { isRealAdmin, now, requireChatUser } from "@/lib/chat/server";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  try {
    const msg = await DB.prepare(`SELECT id, channel_id, author_id, hidden_at FROM chat_messages WHERE id = ?`)
      .bind(params.id)
      .first<{ id: string; channel_id: string; author_id: string; hidden_at: string | null }>();
    if (!msg) return NextResponse.json({ ok: false, error: "Message not found." }, { status: 404 });
    const admin = isRealAdmin(request);
    if (msg.author_id !== user.id && !admin) {
      return NextResponse.json({ ok: false, error: "Only the author or an administrator can hide this." }, { status: 403 });
    }
    if (msg.hidden_at) return NextResponse.json({ ok: true, hidden_at: msg.hidden_at });
    const ts = now();
    await DB.prepare(`UPDATE chat_messages SET hidden_at = ?, hidden_by_id = ?, hidden_by_name = ? WHERE id = ? AND hidden_at IS NULL`)
      .bind(ts, user.id, user.name, msg.id)
      .run();
    await logActivity(
      DB, "chat_message_hide", "chat_message", msg.id,
      `${user.name} hid a chat message in ${msg.channel_id}`,
      { channel: msg.channel_id, by_author: msg.author_id === user.id, by_admin: admin }, user.id
    );
    return NextResponse.json({ ok: true, hidden_at: ts });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
