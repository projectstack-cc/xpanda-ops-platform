// src/lib/chat/purge.ts — chat-02
// Daily floor-chat retention purge (custom-worker.ts scheduled(), 08:00 UTC = 3/4 AM ET, outside both shifts).
// Messages 90 d; reported messages, blocked attempts and reports 365 d. One activity_log row with the counts.
import type { D1Database } from "@cloudflare/workers-types";
import { logActivity } from "../activityLog";
import { CHAT_FLAGGED_RETENTION_DAYS, CHAT_RETENTION_DAYS } from "./constants";
import { daysAgo } from "./server";

export interface ChatPurgeEnv { DB: D1Database }
export interface ChatPurgeCounts { messages: number; reported_messages: number; blocked_attempts: number; reports: number }

export async function runChatPurge(env: ChatPurgeEnv, at: Date = new Date()): Promise<ChatPurgeCounts> {
  const { DB } = env;
  const short = daysAgo(CHAT_RETENTION_DAYS, at);
  const long = daysAgo(CHAT_FLAGGED_RETENTION_DAYS, at);
  const [msgs, flagged, blocked, reports] = await DB.batch([
    DB.prepare(`DELETE FROM chat_messages WHERE reported = 0 AND created_at < ?`).bind(short),
    DB.prepare(`DELETE FROM chat_messages WHERE created_at < ?`).bind(long),
    DB.prepare(`DELETE FROM chat_blocked_attempts WHERE created_at < ?`).bind(long),
    DB.prepare(`DELETE FROM chat_reports WHERE created_at < ?`).bind(long),
  ]);
  const counts: ChatPurgeCounts = {
    messages: msgs.meta?.changes ?? 0,
    reported_messages: flagged.meta?.changes ?? 0,
    blocked_attempts: blocked.meta?.changes ?? 0,
    reports: reports.meta?.changes ?? 0,
  };
  await logActivity(
    DB, "chat_purge", "chat", "purge",
    `Floor chat purge: ${counts.messages} messages, ${counts.reported_messages} reported messages, ` +
      `${counts.blocked_attempts} blocked attempts, ${counts.reports} reports`,
    { ...counts, cutoff_messages: short, cutoff_flagged: long }, null
  );
  return counts;
}
