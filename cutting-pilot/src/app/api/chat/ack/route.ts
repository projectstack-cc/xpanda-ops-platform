// src/app/api/chat/ack/route.ts  →  POST /v2/api/chat/ack (chat-02)
// One-time monitoring-notice acknowledgement per account (required before posting). Idempotent.
// Gated on `chat` (edit) by middleware.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { now, requireChatUser } from "@/lib/chat/server";

export async function POST(request: NextRequest) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  try {
    const ts = now();
    const r = await DB.prepare(`INSERT OR IGNORE INTO chat_acks (user_id, user_name, acknowledged_at) VALUES (?, ?, ?)`)
      .bind(user.id, user.name, ts)
      .run();
    if ((r.meta?.changes ?? 0) > 0) {
      await logActivity(DB, "chat_ack", "chat_ack", user.id, `${user.name} acknowledged the floor chat notice`, {}, user.id);
    }
    return NextResponse.json({ ok: true, acknowledged: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
