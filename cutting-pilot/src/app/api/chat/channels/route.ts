// src/app/api/chat/channels/route.ts  →  GET /v2/api/chat/channels (chat-02)
// Active channels by sort_order, each with the caller's unread count, plus acknowledged / is_admin.
// Gated on `chat` (view) by middleware.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { isRealAdmin, requireChatUser, UNREAD_JOIN_WHERE } from "@/lib/chat/server";

export async function GET(request: NextRequest) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  try {
    const [channels, unread, ack] = await Promise.all([
      DB.prepare(`SELECT id, slug, name, sort_order FROM chat_channels WHERE active = 1 ORDER BY sort_order, name`).all<any>(),
      DB.prepare(`SELECT m.channel_id AS channel_id, COUNT(*) AS n ${UNREAD_JOIN_WHERE} GROUP BY m.channel_id`)
        .bind(user.id, user.id)
        .all<{ channel_id: string; n: number }>(),
      DB.prepare(`SELECT 1 AS x FROM chat_acks WHERE user_id = ?`).bind(user.id).first(),
    ]);
    const counts = new Map((unread.results ?? []).map((r) => [r.channel_id, Number(r.n) || 0]));
    return NextResponse.json({
      ok: true,
      channels: (channels.results ?? []).map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        sort_order: c.sort_order,
        unread: counts.get(c.id) ?? 0,
      })),
      acknowledged: !!ack,
      is_admin: isRealAdmin(request),
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
