// src/lib/chat/server.ts — chat-02
// Shared server helpers for the floor-chat API routes and the purge job.
// No next/server import on purpose: purge.ts (and so custom-worker.ts's cron bundle) uses now()/daysAgo().
import type { D1Database } from "@cloudflare/workers-types";
import { buildFilter, type AdminTerm, type FilterResult } from "./filter";
import { SEED_TERMS } from "./seedTerms";

/** UTC `YYYY-MM-DD HH:MM:SS` (same format as manage/cc-assignments). */
export function now(d: Date = new Date()): string {
  return d.toISOString().replace("T", " ").slice(0, 19);
}

/** `now()` minus n days (n may be fractional). */
export function daysAgo(n: number, from: Date = new Date()): string {
  return now(new Date(from.getTime() - n * 86_400_000));
}

/** Timestamp strings the API accepts for before/after/from/to. */
export const TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
export const DATE_OR_TS_RE = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/;

// ── filter cache (per isolate) ──
export type ChatFilter = (text: string) => FilterResult;
export interface FilterCache { key: string | null; fn: ChatFilter | null }

/**
 * Rebuild the filter only when the key changes. `loadKey` is one cheap query
 * (COUNT(*)||MAX(created_at) of chat_filter_terms); `loadTerms` runs only on a key change.
 * Pure apart from the passed-in loaders, so the self-check drives it with fakes.
 */
export async function resolveFilter(
  cache: FilterCache,
  loadKey: () => Promise<string>,
  loadTerms: () => Promise<AdminTerm[]>
): Promise<ChatFilter> {
  const key = await loadKey();
  if (cache.fn && cache.key === key) return cache.fn;
  const fn = buildFilter(SEED_TERMS, await loadTerms());
  cache.key = key;
  cache.fn = fn;
  return fn;
}

const isolateCache: FilterCache = { key: null, fn: null };

/** Effective filter = seed ∪ admin block − admin allow. Admin term edits apply on the next send, no deploy. */
export function getFilter(DB: D1Database): Promise<ChatFilter> {
  return resolveFilter(
    isolateCache,
    async () => {
      const r = await DB.prepare(
        `SELECT COUNT(*) || '|' || COALESCE(MAX(created_at), '') AS k FROM chat_filter_terms`
      ).first<{ k: string }>();
      return String(r?.k ?? "");
    },
    async () => {
      const rows = await DB.prepare(`SELECT term, lang, mode FROM chat_filter_terms`).all<AdminTerm>();
      return (rows.results ?? []) as AdminTerm[];
    }
  );
}

// ── identity ──
export interface ChatUser { id: string; name: string }

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Author identity comes only from the middleware headers. Returns the user, or a 401 Response. */
export function requireChatUser(request: Request): ChatUser | Response {
  const id = request.headers.get("X-User-Id") || "";
  const name = request.headers.get("X-User-Name") || "";
  if (!id) return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  return { id, name: name || id };
}

export function isRealAdmin(request: Request): boolean {
  return request.headers.get("X-User-Is-Real-Admin") === "1";
}

export async function channelExists(DB: D1Database, id: unknown): Promise<boolean> {
  if (typeof id !== "string" || !id) return false;
  const r = await DB.prepare(`SELECT 1 AS x FROM chat_channels WHERE id = ? AND active = 1`).bind(id).first();
  return !!r;
}

// ── unread ──
/** Unread rule: newer than the caller's chat_reads row (or all if none), not hidden, not the caller's own. */
export const UNREAD_JOIN_WHERE = `
  FROM chat_messages m
  JOIN chat_channels c ON c.id = m.channel_id AND c.active = 1
  LEFT JOIN chat_reads r ON r.user_id = ? AND r.channel_id = m.channel_id
 WHERE m.hidden_at IS NULL
   AND m.author_id != ?
   AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)`;

/** chat-03: the badge total (one query). Shared by GET /v2/api/chat/unread and GET /v2/api/home/me so they can't drift. */
export async function loadChatUnread(DB: D1Database, userId: string): Promise<number> {
  const r = await DB.prepare(`SELECT COUNT(*) AS total ${UNREAD_JOIN_WHERE}`).bind(userId, userId).first<{ total: number }>();
  return Number(r?.total) || 0;
}

// ── message shape (non-admin) ──
export interface ChatMessageOut {
  id: string; body: string; author_name: string; created_at: string; mine: boolean; reported_by_me: boolean;
}
/** SELECT list for non-admin message reads; bind order: (caller id, caller id). Never exposes author_id. */
export const MESSAGE_SELECT = `
  SELECT m.id, m.body, m.author_name, m.created_at,
         CASE WHEN m.author_id = ? THEN 1 ELSE 0 END AS mine,
         EXISTS (SELECT 1 FROM chat_reports rp WHERE rp.message_id = m.id AND rp.reporter_id = ?) AS reported_by_me
    FROM chat_messages m`;

export function toMessageOut(r: any): ChatMessageOut {
  return {
    id: String(r.id),
    body: String(r.body),
    author_name: String(r.author_name),
    created_at: String(r.created_at),
    mine: Number(r.mine) === 1,
    reported_by_me: Number(r.reported_by_me) === 1,
  };
}

/** Escape % _ and \ for `LIKE ? ESCAPE '\'`. */
export function likeEscape(q: string): string {
  return q.replace(/[\\%_]/g, (c) => "\\" + c);
}

/** Inclusive upper bound for a `to` filter: a bare date means the whole day. */
export function toUpperBound(to: string): string {
  return to.length === 10 ? `${to} 23:59:59` : to;
}
