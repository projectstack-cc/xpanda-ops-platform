// src/app/api/chat/unread/route.ts  →  GET /v2/api/chat/unread (chat-02)
// Badge endpoint: { total } = the channels route's unread rule summed over active channels. One query.
// Gated on `chat` (view) by middleware.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { requireChatUser, UNREAD_JOIN_WHERE } from "@/lib/chat/server";

export async function GET(request: NextRequest) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  try {
    const r = await DB.prepare(`SELECT COUNT(*) AS total ${UNREAD_JOIN_WHERE}`).bind(user.id, user.id).first<{ total: number }>();
    return NextResponse.json({ ok: true, total: Number(r?.total) || 0 });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
