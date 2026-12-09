// src/lib/home/me.ts — home-01
// The floor home's "My day" data (GET /v2/api/home/me). Thin wrappers over the existing loaders, so the home
// shows exactly what the Schedule TV, the Safety hub and the Shift Notes card show:
// - tasks: lib/tasks/db loadDayTasks (what /v2/api/tasks/board reads), filtered to the caller's own tasks;
// - safety: lib/safety/records listUserCompletions + readyBlocks (what /v2/api/safety/me + the hub use);
// - notes: loadUnviewedNotes (what /v2/api/notes/unviewed-count reads).
import type { D1Database } from "@cloudflare/workers-types";
import { loadDayTasks, type DayTask } from "@/lib/tasks/db";
import { SHIFT_ORDER, formatSlot, type ShiftKey } from "@/lib/tasks/board";
import { listUserCompletions } from "@/lib/safety/records";
import { readyBlocks } from "@/lib/safety/trainingBlocks";

export interface HomeTask {
  id: string;
  title: string;
  slot_start: string | null;
  slot_label: string | null;
  shift: ShiftKey | null;
  /** The other assignees' names (the caller left out). */
  with: string[];
  jobs: { job_id: string; invoice_number: string }[];
}

export interface HomeSafety { nextBlock?: { id: string; label: string; n: string } }
export interface HomeNotes { unviewed: number; latest?: string }

export interface HomeMe {
  tasks: HomeTask[];
  safety: HomeSafety | null;
  notes: HomeNotes | null;
}

const shiftRank = (s: ShiftKey | null) => (s === null ? SHIFT_ORDER.length : SHIFT_ORDER.indexOf(s));

/**
 * The caller's tasks for one day. A task's shift is its earliest assignee's shift (the Schedule TV's team rule),
 * so 1st-shift tasks come first; within a shift, loadDayTasks' order (slot, NULL last → sort_order → title) holds.
 */
export function myTasks(day: DayTask[], userId: string): HomeTask[] {
  const out: (HomeTask & { i: number })[] = [];
  day.forEach((t, i) => {
    if (!t.assignees.some((a) => a.id === userId)) return;
    const shifts = t.assignees.map((a) => a.shift);
    const shift = shifts.slice().sort((a, b) => shiftRank(a) - shiftRank(b))[0] ?? null;
    out.push({
      i,
      id: t.id,
      title: t.title,
      slot_start: t.slot_start,
      slot_label: formatSlot(t.slot_start, t.slot_end),
      shift,
      with: t.assignees.filter((a) => a.id !== userId).map((a) => a.name),
      jobs: t.jobs
        .filter((j) => typeof j.invoice_number === "string" && j.invoice_number !== "")
        .map((j) => ({ job_id: j.job_id, invoice_number: j.invoice_number as string })),
    });
  });
  out.sort((a, b) => shiftRank(a.shift) - shiftRank(b.shift) || a.i - b.i);
  return out.map(({ i: _i, ...t }) => t);
}

export async function loadMyTasks(DB: D1Database, date: string, userId: string): Promise<HomeTask[]> {
  return myTasks(await loadDayTasks(DB, date), userId);
}

/** The first READY block with no non-voided completion, in block order (the hub's done rule). */
export function nextSafetyBlock(completedBlockIds: Iterable<string>): HomeSafety {
  const done = new Set(completedBlockIds);
  const b = readyBlocks().find((x) => !done.has(x.id));
  return b ? { nextBlock: { id: b.id, n: b.n, label: `Block ${b.n}` } } : {};
}

export async function loadSafety(DB: D1Database, userId: string): Promise<HomeSafety> {
  const rows = await listUserCompletions(DB, userId);
  return nextSafetyBlock(rows.map((r) => r.block_id));
}

/** Shared with /v2/api/notes/unviewed-count: unviewed count + the newest unviewed note's subject. */
export async function loadUnviewedNotes(DB: D1Database): Promise<{ count: number; latestSubject: string | null }> {
  const countRow = await DB.prepare(`SELECT COUNT(*) AS c FROM shift_notes WHERE viewed_at IS NULL`).first<{ c: number }>();
  const latestRow = await DB.prepare(
    `SELECT subject FROM shift_notes WHERE viewed_at IS NULL ORDER BY created_at DESC LIMIT 1`
  ).first<{ subject: string }>();
  return { count: countRow?.c ?? 0, latestSubject: latestRow?.subject ?? null };
}

export async function loadNotes(DB: D1Database): Promise<HomeNotes> {
  const { count, latestSubject } = await loadUnviewedNotes(DB);
  const first = (latestSubject ?? "").split(/\r?\n/)[0].trim();
  return count > 0 && first ? { unviewed: count, latest: first } : { unviewed: count };
}

type Perms = Record<string, { view?: boolean; edit?: boolean }>;

/** View on `key` (or Administrator), from the middleware's X-User-Is-Admin / X-User-Permissions headers. */
export function headerCanView(headers: { get(name: string): string | null }, key: string): boolean {
  if (headers.get("X-User-Is-Admin") === "1") return true;
  let perms: Perms = {};
  try { perms = JSON.parse(headers.get("X-User-Permissions") || "{}") as Perms; } catch { perms = {}; }
  return !!perms?.[key]?.view;
}
