// src/app/api/chat/admin/messages/route.ts  →  GET /v2/api/chat/admin/messages (chat-02)
// Real admin only. ?channel=&q=&from=&to=&hidden=all|only|none&reported=1&before=
// Includes hidden messages, author_id, hide fields and report_count. Newest first, 100 per page
// (has_more + pass the last created_at as `before` for the next page).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { requireRealAdmin } from "@/lib/admin/guard";
import { DATE_OR_TS_RE, likeEscape, toUpperBound, TS_RE } from "@/lib/chat/server";

const PAGE = 100;

export async function GET(request: NextRequest) {
  const denied = requireRealAdmin(request);
  if (denied) return denied;
  const { DB } = await getEnv();
  try {
    const sp = request.nextUrl.searchParams;
    const where: string[] = [];
    const binds: unknown[] = [];

    const channel = sp.get("channel");
    if (channel) { where.push("m.channel_id = ?"); binds.push(channel); }
    const q = (sp.get("q") ?? "").trim();
    if (q) { where.push("LOWER(m.body) LIKE ? ESCAPE '\\'"); binds.push(`%${likeEscape(q.toLowerCase())}%`); }
    const from = sp.get("from");
    const to = sp.get("to");
    const before = sp.get("before");
    if ((from && !DATE_OR_TS_RE.test(from)) || (to && !DATE_OR_TS_RE.test(to)) || (before && !TS_RE.test(before))) {
      return NextResponse.json({ ok: false, error: "Bad date: use YYYY-MM-DD or YYYY-MM-DD HH:MM:SS." }, { status: 400 });
    }
    if (from) { where.push("m.created_at >= ?"); binds.push(from); }
    if (to) { where.push("m.created_at <= ?"); binds.push(toUpperBound(to)); }
    if (before) { where.push("m.created_at < ?"); binds.push(before); }
    const hidden = sp.get("hidden") ?? "all";
    if (!["all", "only", "none"].includes(hidden)) {
      return NextResponse.json({ ok: false, error: "hidden must be all, only or none." }, { status: 400 });
    }
    if (hidden === "only") where.push("m.hidden_at IS NOT NULL");
    if (hidden === "none") where.push("m.hidden_at IS NULL");
    if (sp.get("reported") === "1") where.push("m.reported = 1");

    const r = await DB.prepare(
      `SELECT m.id, m.channel_id, c.name AS channel_name, m.body, m.author_id, m.author_name, m.created_at,
              m.hidden_at, m.hidden_by_id, m.hidden_by_name, m.reported,
              (SELECT COUNT(*) FROM chat_reports rp WHERE rp.message_id = m.id) AS report_count
         FROM chat_messages m
         LEFT JOIN chat_channels c ON c.id = m.channel_id
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ?`
    ).bind(...binds, PAGE + 1).all<any>();
    const rows = r.results ?? [];
    const messages = rows.slice(0, PAGE).map((m) => ({
      ...m,
      reported: Number(m.reported) === 1,
      report_count: Number(m.report_count) || 0,
    }));
    return NextResponse.json({ ok: true, messages, has_more: rows.length > PAGE });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
