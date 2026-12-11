"use client";
// src/components/admin/chat/shared.tsx — chat-04
// Helpers shared by the Admin → Chat panels. chatApi mirrors lib/admin/client adminApi (never throws) but takes the
// full /v2/api/chat/... path (the chat admin API lives outside adminApi's /v2/api/admin base) and returns the HTTP
// status, so callers can tell a 409 (duplicate term, already allowed) from a real error.
import { useState } from "react";
import { btnDangerSm, btnSm } from "@/lib/admin/client";
import { formatEtDateTime } from "@/lib/etDateTime";

export type ChatApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string };

export async function chatApi<T = any>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<ChatApiResult<T>> {
  try {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const error = data?.error || `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: data?.detail ? `${error} — ${data.detail}` : error };
    }
    return { ok: true, status: res.status, data: data as T };
  } catch {
    return { ok: false, status: 0, error: "Network error" };
  }
}

// ── types (the chat-02 admin API shapes) ──
export interface AdminChatMessage {
  id: string; channel_id: string; channel_name: string | null; body: string;
  author_id: string; author_name: string; created_at: string;
  hidden_at: string | null; hidden_by_id: string | null; hidden_by_name: string | null;
  reported: boolean; report_count: number;
}
export interface BlockedAttempt {
  id: string; channel_id: string; channel_name: string | null; body: string; matched: string[];
  author_id: string; author_name: string; created_at: string;
}
export interface ChatReport {
  id: string; message_id: string; reporter_id: string; reporter_name: string; reason: string | null;
  created_at: string; resolved_at: string | null; resolved_by_name: string | null;
  message: {
    id: string; body: string; author_id: string; author_name: string; channel_id: string; channel_name: string | null;
    created_at: string; hidden: boolean; hidden_at: string | null; hidden_by_name: string | null;
  } | null;
}
export interface FilterTerm { id: string; term: string; lang: string; mode: "block" | "allow"; created_by_name: string; created_at: string }

// ── time ranges ──
export type RangeKey = "24h" | "7d" | "30d" | "90d" | "custom";
export const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "custom", label: "Custom…" },
];
const HOURS: Record<Exclude<RangeKey, "custom">, number> = { "24h": 24, "7d": 168, "30d": 720, "90d": 2160 };

/** UTC "YYYY-MM-DD HH:MM:SS" — the stored created_at format. */
export const utcTs = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

/** UTC instant of 00:00 ET on an ET calendar date (EST or EDT, whichever applies that day). */
function etMidnightMs(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
  for (const off of [5, 4]) {
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), off);
    if (Number(fmt.format(ms)) === 0) return ms;
  }
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 5);
}

/** from/to query params (UTC timestamps) for a range; custom uses ET calendar days, `to` inclusive. */
export function rangeParams(range: RangeKey, from: string, to: string, now = Date.now()): { from?: string; to?: string } {
  if (range !== "custom") return { from: utcTs(now - HOURS[range] * 3_600_000) };
  const out: { from?: string; to?: string } = {};
  const f = from ? etMidnightMs(from) : null;
  if (f != null) out.from = utcTs(f);
  if (to) {
    const d = new Date(`${to}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    const next = etMidnightMs(d.toISOString().slice(0, 10));
    if (next != null) out.to = utcTs(next - 1000);
  }
  return out;
}

export const et = (ts: string | null | undefined) => formatEtDateTime(ts) ?? ts ?? "";

/** "[ET time] [channel] author: body" — for pasting into an HR email. */
export function copyLine(m: { created_at: string; channel: string; author_name: string; body: string }): string {
  return `[${et(m.created_at)}] [${m.channel}] ${m.author_name}: ${m.body}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

// ── small shared UI ──
export const chipCls = "inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] font-semibold leading-none whitespace-nowrap";
export const chipMuted = `${chipCls} border-[var(--border)] bg-[var(--ghost-bg)] text-text`;
export const chipDanger = `${chipCls} border-[var(--danger-soft-border)] bg-[var(--danger-soft-bg)] text-danger-ink`;
export const chipWarn = `${chipCls} border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]`;
export const chipSuccess = `${chipCls} border-[var(--border)] bg-[var(--surface)] text-success-ink`;
export const thCls = "px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-muted";
export const tdCls = "px-3 py-2 align-top";

/** A button that turns into an inline "Sure? Confirm / Cancel" row. Not a modal. */
export function InlineConfirm({
  label, confirmLabel, prompt, onConfirm, danger = false, testId,
}: { label: string; confirmLabel: string; prompt: string; onConfirm: () => Promise<boolean>; danger?: boolean; testId?: string }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) {
    return (
      <button type="button" className={btnSm} onClick={() => setAsking(true)} data-testid={testId}>
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid={testId ? `${testId}-confirm` : undefined}>
      <span className="text-xs text-muted">{prompt}</span>
      <button
        type="button"
        disabled={busy}
        className={danger ? btnDangerSm : btnSm}
        data-testid={testId ? `${testId}-yes` : undefined}
        onClick={async () => {
          setBusy(true);
          const ok = await onConfirm();
          setBusy(false);
          if (ok) setAsking(false);
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className={btnSm} onClick={() => setAsking(false)}>
        Cancel
      </button>
    </span>
  );
}

/** Range select + custom from/to date inputs. */
export function RangeFilter({
  range, from, to, onRange, onFrom, onTo,
}: { range: RangeKey; from: string; to: string; onRange: (r: RangeKey) => void; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  const dateCls =
    "h-11 px-2 text-xs rounded-lg border border-[var(--border)] bg-surface text-text focus:outline-hidden focus:border-[var(--brand)]";
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select
        aria-label="Time range"
        value={range}
        onChange={(e) => onRange(e.target.value as RangeKey)}
        data-testid="chat-range"
        className="h-11 px-3 text-xs rounded-lg border border-[var(--border)] bg-surface text-text focus:outline-hidden focus:border-[var(--brand)] cursor-pointer"
      >
        {RANGE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      {range === "custom" && (
        <>
          <input type="date" aria-label="From (ET)" value={from} onChange={(e) => onFrom(e.target.value)} className={dateCls} data-testid="chat-range-from" />
          <span className="text-xs text-muted">to</span>
          <input type="date" aria-label="To (ET)" value={to} onChange={(e) => onTo(e.target.value)} className={dateCls} data-testid="chat-range-to" />
        </>
      )}
    </span>
  );
}
