// src/app/api/chat/admin/blocked/route.ts  →  GET /v2/api/chat/admin/blocked (chat-02)
// Real admin only. ?from=&to=&before=  Blocked send attempts with `matched` parsed. Newest first, 100 per page.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { requireRealAdmin } from "@/lib/admin/guard";
import { DATE_OR_TS_RE, toUpperBound, TS_RE } from "@/lib/chat/server";

const PAGE = 100;

function parseMatched(raw: unknown): string[] {
  try {
    const v = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export async function GET(request: NextRequest) {
  const denied = requireRealAdmin(request);
  if (denied) return denied;
  const { DB } = await getEnv();
  try {
    const sp = request.nextUrl.searchParams;
    const from = sp.get("from");
    const to = sp.get("to");
    const before = sp.get("before");
    if ((from && !DATE_OR_TS_RE.test(from)) || (to && !DATE_OR_TS_RE.test(to)) || (before && !TS_RE.test(before))) {
      return NextResponse.json({ ok: false, error: "Bad date: use YYYY-MM-DD or YYYY-MM-DD HH:MM:SS." }, { status: 400 });
    }
    const where: string[] = [];
    const binds: unknown[] = [];
    if (from) { where.push("b.created_at >= ?"); binds.push(from); }
    if (to) { where.push("b.created_at <= ?"); binds.push(toUpperBound(to)); }
    if (before) { where.push("b.created_at < ?"); binds.push(before); }

    const r = await DB.prepare(
      `SELECT b.id, b.channel_id, c.name AS channel_name, b.body, b.matched, b.author_id, b.author_name, b.created_at
         FROM chat_blocked_attempts b
         LEFT JOIN chat_channels c ON c.id = b.channel_id
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY b.created_at DESC, b.id DESC
        LIMIT ?`
    ).bind(...binds, PAGE + 1).all<any>();
    const rows = r.results ?? [];
    const attempts = rows.slice(0, PAGE).map((b) => ({ ...b, matched: parseMatched(b.matched) }));
    return NextResponse.json({ ok: true, attempts, has_more: rows.length > PAGE });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
