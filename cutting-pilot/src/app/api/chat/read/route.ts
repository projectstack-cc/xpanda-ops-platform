// src/app/api/chat/read/route.ts  →  POST /v2/api/chat/read { channel } (chat-02)
// Marks a channel read for the caller (chat_reads.last_read_at = now()). No activity log (noise).
// Gated on `chat` (edit) by middleware.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { channelExists, now, requireChatUser } from "@/lib/chat/server";

export async function POST(request: NextRequest) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const channel = body?.channel;
    if (!(await channelExists(DB, channel))) {
      return NextResponse.json({ ok: false, error: "Unknown channel." }, { status: 400 });
    }
    const ts = now();
    await DB.prepare(
      `INSERT INTO chat_reads (user_id, channel_id, last_read_at) VALUES (?, ?, ?)
       ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_at = excluded.last_read_at`
    )
      .bind(user.id, channel, ts)
      .run();
    return NextResponse.json({ ok: true, last_read_at: ts });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
