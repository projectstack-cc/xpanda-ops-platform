// src/app/api/chat/messages/[id]/report/route.ts  →  POST /v2/api/chat/messages/:id/report { reason? } (chat-02)
// Anyone with `chat`; once per (message, reporter) → 409 already_reported; own message → 400.
// Hidden messages still accept reports. Sets chat_messages.reported = 1 (365-day retention).
// Gated on `chat` (edit) by middleware.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { now, requireChatUser } from "@/lib/chat/server";

const REASON_MAX = 200;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  let input: any = {};
  try {
    const text = await request.text();
    input = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const rawReason = input?.reason;
    if (rawReason != null && typeof rawReason !== "string") {
      return NextResponse.json({ ok: false, error: "reason must be text." }, { status: 400 });
    }
    const reason = (rawReason ?? "").trim();
    if (reason.length > REASON_MAX) {
      return NextResponse.json({ ok: false, error: `reason must be ${REASON_MAX} characters or fewer.` }, { status: 400 });
    }

    const msg = await DB.prepare(`SELECT id, channel_id, author_id FROM chat_messages WHERE id = ?`)
      .bind(params.id)
      .first<{ id: string; channel_id: string; author_id: string }>();
    if (!msg) return NextResponse.json({ ok: false, error: "Message not found." }, { status: 404 });
    if (msg.author_id === user.id) {
      return NextResponse.json({ ok: false, error: "cannot_report_own" }, { status: 400 });
    }
    const dup = await DB.prepare(`SELECT 1 AS x FROM chat_reports WHERE message_id = ? AND reporter_id = ?`)
      .bind(msg.id, user.id)
      .first();
    if (dup) return NextResponse.json({ ok: false, error: "already_reported" }, { status: 409 });

    const id = crypto.randomUUID();
    await DB.batch([
      DB.prepare(
        `INSERT INTO chat_reports (id, message_id, reporter_id, reporter_name, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(id, msg.id, user.id, user.name, reason || null, now()),
      DB.prepare(`UPDATE chat_messages SET reported = 1 WHERE id = ?`).bind(msg.id),
    ]);
    await logActivity(
      DB, "chat_message_report", "chat_report", id,
      `${user.name} reported a chat message in ${msg.channel_id}`,
      { message_id: msg.id, channel: msg.channel_id, reason: reason || null }, user.id
    );
    return NextResponse.json({ ok: true, id });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
