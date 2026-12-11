// src/app/api/chat/messages/route.ts  →  GET/POST /v2/api/chat/messages (chat-02)
// GET  ?channel=&before=&after=&limit=  non-hidden messages, oldest→newest. Default: newest 50.
//      before = page back (created_at < before). after = poll (created_at >= after, max 200) — INCLUSIVE because
//      created_at has 1 s resolution: a message posted in the same second as the last one seen would otherwise be
//      missed for good. The client dedupes by id. limit caps at 100 (ignored for after).
// POST { channel, body }  channel → ack → rate limit → validateBody → filter (blocked: 422, attempt logged) → insert.
// Gated on `chat` by middleware. Never returns author_id, and never echoes a blocked attempt's body or matched terms.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { CHAT_BLOCKED_MESSAGE } from "@/lib/chat/constants";
import { validateBody } from "@/lib/chat/filter";
import {
  channelExists, getFilter, MESSAGE_SELECT, now, requireChatUser, toMessageOut, TS_RE,
} from "@/lib/chat/server";

const RATE_LIMIT = 10;          // messages + blocked attempts per user …
const RATE_WINDOW_MS = 60_000;  // … per 60 s

export async function GET(request: NextRequest) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  try {
    const sp = request.nextUrl.searchParams;
    const channel = sp.get("channel");
    const before = sp.get("before");
    const after = sp.get("after");
    if (!(await channelExists(DB, channel))) {
      return NextResponse.json({ ok: false, error: "Unknown channel." }, { status: 400 });
    }
    if ((before && !TS_RE.test(before)) || (after && !TS_RE.test(after))) {
      return NextResponse.json({ ok: false, error: "before/after must be YYYY-MM-DD HH:MM:SS." }, { status: 400 });
    }
    const rawLimit = Number(sp.get("limit") ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;

    let rows: any[];
    if (after) {
      const r = await DB.prepare(
        `${MESSAGE_SELECT} WHERE m.channel_id = ? AND m.hidden_at IS NULL AND m.created_at >= ?
          ORDER BY m.created_at ASC, m.id ASC LIMIT 200`
      ).bind(user.id, user.id, channel, after).all();
      rows = r.results ?? [];
    } else {
      const r = await DB.prepare(
        `${MESSAGE_SELECT} WHERE m.channel_id = ? AND m.hidden_at IS NULL ${before ? "AND m.created_at < ?" : ""}
          ORDER BY m.created_at DESC, m.id DESC LIMIT ?`
      ).bind(...(before ? [user.id, user.id, channel, before, limit] : [user.id, user.id, channel, limit])).all();
      rows = (r.results ?? []).reverse();
    }
    return NextResponse.json({ ok: true, messages: rows.map(toMessageOut) });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const user = requireChatUser(request);
  if (user instanceof Response) return user;
  const { DB } = await getEnv();
  let input: any;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  try {
    // 1. channel
    const channel = input?.channel;
    if (!(await channelExists(DB, channel))) {
      return NextResponse.json({ ok: false, error: "Unknown channel." }, { status: 400 });
    }
    // 2. acknowledgement
    const ack = await DB.prepare(`SELECT 1 AS x FROM chat_acks WHERE user_id = ?`).bind(user.id).first();
    if (!ack) return NextResponse.json({ ok: false, error: "ack_required" }, { status: 403 });
    // 3. rate limit (messages + blocked attempts)
    const since = now(new Date(Date.now() - RATE_WINDOW_MS));
    const rl = await DB.prepare(
      `SELECT (SELECT COUNT(*) FROM chat_messages WHERE author_id = ? AND created_at >= ?)
            + (SELECT COUNT(*) FROM chat_blocked_attempts WHERE author_id = ? AND created_at >= ?) AS n`
    ).bind(user.id, since, user.id, since).first<{ n: number }>();
    if ((Number(rl?.n) || 0) >= RATE_LIMIT) {
      return NextResponse.json({ ok: false, error: "slow_down" }, { status: 429 });
    }
    // 4. body
    const v = validateBody(input?.body);
    if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
    const body = v.body;
    const ts = now();
    // 5. filter
    const result = (await getFilter(DB))(body);
    if (!result.ok) {
      const attemptId = crypto.randomUUID();
      await DB.prepare(
        `INSERT INTO chat_blocked_attempts (id, channel_id, body, matched, author_id, author_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(attemptId, channel, body, JSON.stringify(result.matched), user.id, user.name, ts).run();
      await logActivity(
        DB, "chat_message_blocked", "chat_blocked_attempt", attemptId,
        `Blocked chat message from ${user.name} in ${channel}`,
        { channel, matched: result.matched }, user.id
      );
      return NextResponse.json({ ok: false, error: "blocked", message: CHAT_BLOCKED_MESSAGE }, { status: 422 });
    }
    // 6. insert
    const id = crypto.randomUUID();
    await DB.prepare(
      `INSERT INTO chat_messages (id, channel_id, body, author_id, author_name, created_at, reported)
       VALUES (?, ?, ?, ?, ?, ?, 0)`
    ).bind(id, channel, body, user.id, user.name, ts).run();
    await logActivity(DB, "chat_message_post", "chat_message", id, `${user.name} posted in ${channel}`, { channel }, user.id);
    return NextResponse.json({
      ok: true,
      message: toMessageOut({ id, body, author_name: user.name, created_at: ts, mine: 1, reported_by_me: 0 }),
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
