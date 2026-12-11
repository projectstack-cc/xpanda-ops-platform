// src/app/api/chat/admin/terms/route.ts  →  GET/POST /v2/api/chat/admin/terms (chat-02)
// Real admin only. GET: admin rows + seed counts per language (the seed words never go to the client).
// POST { term, lang, mode }: term trimmed + lowercased, 1–60 chars; lang ∈ CHAT_LANGS; mode block|allow; dup → 409.
// The send path's filter cache keys on COUNT||MAX(created_at), so a change applies on the next send.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { requireRealAdmin } from "@/lib/admin/guard";
import { CHAT_LANGS } from "@/lib/chat/constants";
import { SEED_TERMS } from "@/lib/chat/seedTerms";
import { now } from "@/lib/chat/server";

const TERM_MAX = 60;

export async function GET(request: NextRequest) {
  const denied = requireRealAdmin(request);
  if (denied) return denied;
  const { DB } = await getEnv();
  try {
    const r = await DB.prepare(
      `SELECT id, term, lang, mode, created_by_name, created_at FROM chat_filter_terms ORDER BY created_at DESC, term`
    ).all();
    const seed_counts = { en: 0, es: 0, ht: 0 };
    for (const s of SEED_TERMS) seed_counts[s.lang]++;
    return NextResponse.json({ ok: true, admin: r.results ?? [], seed_counts });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = requireRealAdmin(request);
  if (denied) return denied;
  const { DB } = await getEnv();
  let input: any;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const term = typeof input?.term === "string" ? input.term.trim().toLowerCase() : "";
    const lang = input?.lang;
    const mode = input?.mode;
    if (!term || term.length > TERM_MAX) {
      return NextResponse.json({ ok: false, error: `term must be 1–${TERM_MAX} characters.` }, { status: 400 });
    }
    if (!(CHAT_LANGS as readonly string[]).includes(lang)) {
      return NextResponse.json({ ok: false, error: `lang must be one of ${CHAT_LANGS.join(", ")}.` }, { status: 400 });
    }
    if (mode !== "block" && mode !== "allow") {
      return NextResponse.json({ ok: false, error: "mode must be block or allow." }, { status: 400 });
    }
    const dup = await DB.prepare(`SELECT 1 AS x FROM chat_filter_terms WHERE term = ?`).bind(term).first();
    if (dup) return NextResponse.json({ ok: false, error: "duplicate" }, { status: 409 });

    const actorId = request.headers.get("X-User-Id") || null;
    const actorName = request.headers.get("X-User-Name") || "";
    const id = crypto.randomUUID();
    const ts = now();
    try {
      await DB.prepare(
        `INSERT INTO chat_filter_terms (id, term, lang, mode, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(id, term, lang, mode, actorName, ts).run();
    } catch (e: any) {
      if (/UNIQUE/i.test(String(e?.message || e))) {
        return NextResponse.json({ ok: false, error: "duplicate" }, { status: 409 });
      }
      throw e;
    }
    await logActivity(DB, "chat_filter_term_add", "chat_filter_term", id, `${actorName} added chat filter term (${mode})`, { term, lang, mode }, actorId);
    return NextResponse.json({ ok: true, term: { id, term, lang, mode, created_by_name: actorName, created_at: ts } });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
