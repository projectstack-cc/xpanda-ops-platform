"use client";
// src/app/chat/ChatBoard.tsx — chat-03
// Floor chat for operators / loaders on phones and tablets: ack gate → channel tabs (unread chips) → permanent
// monitoring strip → message list → composer. API: /v2/api/chat/* (chat-02).
// - Ack: GET channels; acknowledged=false → ChatAckModal (not dismissible); nothing else is fetched until "I understand".
// - Messages: newest page on open; "Load older" (before = oldest.created_at, scroll position kept); 10 s poll while
//   visible with after = newest.created_at — `after` is INCLUSIVE, so everything merges by id (no duplicates).
// - Tabs' unread: GET channels every 30 s. Mark read on open and when new messages land while at the bottom
//   (throttled to once per 10 s per channel, with a trailing call); the tab's count clears locally right away.
// - Fetch errors keep the last list and show "Reconnecting…"; the next tick retries. Never blanks the screen.
// - Bodies are plain text (React text nodes), shown as typed — never translated, never HTML.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ChevronUp, Eye, MessagesSquare, WifiOff } from "lucide-react";
import { useLang } from "@/components/lang";
import { SkelBar, SkelRegion } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";
import ChatAckModal from "./ChatAckModal";
import ChatComposer, { type ComposerNotice } from "./ChatComposer";
import ChatMessageRow, { type ChatMessage, type ReportOutcome } from "./ChatMessageRow";

interface Channel { id: string; name: string; unread: number }

const STORAGE_KEY = "xpanda_chat_channel_v1";
const POLL_MS = 10_000;
const CHANNELS_MS = 30_000;
const READ_THROTTLE_MS = 10_000;
const PAGE = 50;
const NEAR_BOTTOM_PX = 120;
const GROUP_MS = 5 * 60_000;
const TZ = "America/New_York";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

// ── time (ET) ──
const parseTs = (s: string) => new Date(s.replace(" ", "T") + "Z");
const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });
const dayKeyFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric" });
const shortDayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "numeric", day: "numeric" });
function timeLabel(ts: string, todayKey: string): string {
  const d = parseTs(ts);
  if (Number.isNaN(d.getTime())) return "";
  const tm = timeFmt.format(d);
  return dayKeyFmt.format(d) === todayKey ? tm : `${shortDayFmt.format(d)} ${tm}`;
}

/** Merge by id (incoming wins), ordered like the server: created_at, then id. */
function mergeById(cur: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map(cur.map((m) => [m.id, m]));
  for (const m of incoming) map.set(m.id, m);
  return Array.from(map.values()).sort((a, b) =>
    a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  );
}

function readStoredChannel(): string | null {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}
function storeChannel(id: string) {
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* ignore */ }
}

async function getJson(url: string, init?: RequestInit): Promise<{ status: number; json: any }> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}
const postJson = (url: string, body?: unknown) =>
  getJson(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

type Phase = "loading" | "error" | "ack" | "ready";
type PendingScroll = { kind: "bottom" } | { kind: "keep"; prevHeight: number; prevTop: number } | null;

export default function ChatBoard() {
  const { t } = useLang();

  const [phase, setPhase] = useState<Phase>("loading");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [channelId, setChannelId] = useState<string | null>(null);

  const [msgs, setMsgs] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [showPill, setShowPill] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<ComposerNotice>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [ackBusy, setAckBusy] = useState(false);
  const [ackError, setAckError] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const pendingScrollRef = useRef<PendingScroll>(null);
  const channelRef = useRef<string | null>(null);
  const msgsRef = useRef<ChatMessage[]>([]);
  const loadedRef = useRef(false);
  const phaseRef = useRef<Phase>("loading");
  const lastReadRef = useRef<Record<string, number>>({});
  const readTimerRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pollingRef = useRef(false);

  channelRef.current = channelId;
  msgsRef.current = msgs;
  loadedRef.current = loaded;
  phaseRef.current = phase;

  const channelName = useCallback(
    (c: Channel) => {
      const key = `chat.channel.${c.id}`;
      const v = t(key);
      return v === key ? c.name : v;
    },
    [t]
  );

  // ── toast ──
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);

  // ── mark read (throttled per channel, trailing call) ──
  const sendRead = useCallback((ch: string) => {
    lastReadRef.current[ch] = Date.now();
    void postJson("/v2/api/chat/read", { channel: ch }).catch(() => {});
  }, []);
  const markRead = useCallback(
    (ch: string) => {
      setChannels((cs) => cs.map((c) => (c.id === ch ? { ...c, unread: 0 } : c)));
      const since = Date.now() - (lastReadRef.current[ch] ?? 0);
      if (since >= READ_THROTTLE_MS) {
        sendRead(ch);
        return;
      }
      if (readTimerRef.current[ch]) return;
      readTimerRef.current[ch] = setTimeout(() => {
        delete readTimerRef.current[ch];
        sendRead(ch);
      }, READ_THROTTLE_MS - since);
    },
    [sendRead]
  );
  useEffect(() => {
    const timers = readTimerRef.current;
    return () => { for (const k of Object.keys(timers)) clearTimeout(timers[k]); };
  }, []);

  // ── channels ──
  const loadChannels = useCallback(async (initial: boolean) => {
    try {
      const { status, json } = await getJson("/v2/api/chat/channels");
      if (status !== 200 || !json?.ok) throw new Error(String(status));
      const list: Channel[] = (json.channels ?? []).map((c: any) => ({ id: String(c.id), name: String(c.name), unread: Number(c.unread) || 0 }));
      const cur = channelRef.current;
      // The open channel shows 0 while the reader is at the bottom (its read may still be throttled).
      setChannels(list.map((c) => (c.id === cur && nearBottomRef.current && phaseRef.current === "ready" ? { ...c, unread: 0 } : c)));
      setIsAdmin(!!json.is_admin);
      if (initial) {
        const stored = readStoredChannel();
        setChannelId(list.some((c) => c.id === stored) ? stored : list[0]?.id ?? null);
        setPhase(json.acknowledged ? "ready" : "ack");
      }
    } catch {
      if (initial) setPhase("error");
    }
  }, []);

  useEffect(() => { void loadChannels(true); }, [loadChannels]);

  // ── messages ──
  const fetchNewest = useCallback(async (ch: string) => {
    try {
      const { status, json } = await getJson(`/v2/api/chat/messages?channel=${encodeURIComponent(ch)}`);
      if (channelRef.current !== ch) return;
      if (status !== 200 || !json?.ok) throw new Error(String(status));
      const page: ChatMessage[] = json.messages ?? [];
      pendingScrollRef.current = { kind: "bottom" };
      setMsgs((cur) => mergeById(cur, page));
      setHasOlder(page.length >= PAGE);
      setLoaded(true);
      setReconnecting(false);
      markRead(ch);
    } catch {
      if (channelRef.current === ch) setReconnecting(true);
    }
  }, [markRead]);

  // Open a channel (and re-open after an ack).
  useEffect(() => {
    if (phase !== "ready" || !channelId) return;
    storeChannel(channelId);
    setMsgs([]);
    setLoaded(false);
    setHasOlder(false);
    setShowPill(false);
    setOpenMenuId(null);
    setNotice(null);
    setReconnecting(false);
    nearBottomRef.current = true;
    void fetchNewest(channelId);
  }, [phase, channelId, fetchNewest]);

  const poll = useCallback(async () => {
    const ch = channelRef.current;
    if (document.hidden || phaseRef.current !== "ready" || !ch || pollingRef.current) return;
    if (!loadedRef.current) {
      await fetchNewest(ch);
      return;
    }
    const newest = msgsRef.current[msgsRef.current.length - 1];
    if (!newest) {
      await fetchNewest(ch);
      return;
    }
    pollingRef.current = true;
    try {
      const { status, json } = await getJson(
        `/v2/api/chat/messages?channel=${encodeURIComponent(ch)}&after=${encodeURIComponent(newest.created_at)}`
      );
      if (channelRef.current !== ch) return;
      if (status !== 200 || !json?.ok) throw new Error(String(status));
      const incoming: ChatMessage[] = json.messages ?? [];
      const have = new Set(msgsRef.current.map((m) => m.id));
      const fresh = incoming.filter((m) => !have.has(m.id));
      setReconnecting(false);
      if (fresh.length === 0) return;
      if (nearBottomRef.current) {
        pendingScrollRef.current = { kind: "bottom" };
        markRead(ch);
      } else if (fresh.some((m) => !m.mine)) {
        setShowPill(true);
      }
      setMsgs((cur) => mergeById(cur, fresh));
    } catch {
      if (channelRef.current === ch) setReconnecting(true);
    } finally {
      pollingRef.current = false;
    }
  }, [fetchNewest, markRead]);

  // 10 s message poll + 30 s channel refresh, paused while hidden; refetch when the tab becomes visible.
  useEffect(() => {
    if (phase !== "ready") return;
    const p = setInterval(() => { if (!document.hidden) void poll(); }, POLL_MS);
    const c = setInterval(() => { if (!document.hidden) void loadChannels(false); }, CHANNELS_MS);
    const onVis = () => {
      if (document.hidden) return;
      void poll();
      void loadChannels(false);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(p);
      clearInterval(c);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [phase, poll, loadChannels]);

  // Apply a pending scroll after the list renders.
  useLayoutEffect(() => {
    const el = listRef.current;
    const ps = pendingScrollRef.current;
    if (!el || !ps) return;
    pendingScrollRef.current = null;
    if (ps.kind === "bottom") el.scrollTop = el.scrollHeight;
    else el.scrollTop = ps.prevTop + (el.scrollHeight - ps.prevHeight);
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  }, [msgs]);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    nearBottomRef.current = near;
    if (near && showPill) {
      setShowPill(false);
      if (channelId) markRead(channelId);
    }
  }

  function jumpToBottom() {
    const el = listRef.current;
    if (!el) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    setShowPill(false);
    if (channelId) markRead(channelId);
  }

  async function loadOlder() {
    const ch = channelId;
    const oldest = msgs[0];
    const el = listRef.current;
    if (!ch || !oldest || !el || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const { status, json } = await getJson(
        `/v2/api/chat/messages?channel=${encodeURIComponent(ch)}&before=${encodeURIComponent(oldest.created_at)}&limit=${PAGE}`
      );
      if (channelRef.current !== ch) return;
      if (status !== 200 || !json?.ok) throw new Error(String(status));
      const page: ChatMessage[] = json.messages ?? [];
      pendingScrollRef.current = { kind: "keep", prevHeight: el.scrollHeight, prevTop: el.scrollTop };
      setMsgs((cur) => mergeById(cur, page));
      setHasOlder(page.length >= PAGE);
      setReconnecting(false);
    } catch {
      setReconnecting(true);
    } finally {
      setLoadingOlder(false);
    }
  }

  // ── actions ──
  async function agree() {
    setAckBusy(true);
    setAckError(false);
    try {
      const { status, json } = await postJson("/v2/api/chat/ack");
      if (status !== 200 || !json?.ok) throw new Error(String(status));
      setPhase("ready");
    } catch {
      setAckError(true);
    } finally {
      setAckBusy(false);
    }
  }

  async function send() {
    const ch = channelId;
    if (!ch || sending) return;
    setSending(true);
    try {
      const { status, json } = await postJson("/v2/api/chat/messages", { channel: ch, body: text });
      if (status === 200 && json?.ok && json.message) {
        pendingScrollRef.current = { kind: "bottom" };
        if (channelRef.current === ch) setMsgs((cur) => mergeById(cur, [json.message]));
        setText("");
        setNotice(null);
      } else if (status === 422) {
        setNotice({ kind: "danger", text: t("chat.blocked") });
      } else if (status === 429) {
        setNotice({ kind: "warn", text: t("chat.slowDown") });
      } else if (status === 403 && json?.error === "ack_required") {
        setNotice(null);
        setPhase("ack");
      } else {
        setNotice({ kind: "danger", text: typeof json?.error === "string" && status === 400 ? json.error : t("chat.sendError") });
      }
    } catch {
      setNotice({ kind: "danger", text: t("chat.sendError") });
    } finally {
      setSending(false);
    }
  }

  const report = useCallback(async (id: string, reason: string): Promise<ReportOutcome> => {
    try {
      const { status, json } = await postJson(`/v2/api/chat/messages/${encodeURIComponent(id)}/report`, reason ? { reason } : {});
      const mark = () => setMsgs((cur) => cur.map((m) => (m.id === id ? { ...m, reported_by_me: true } : m)));
      if (status === 200 && json?.ok) {
        mark();
        setToast(t("chat.reported"));
        return "ok";
      }
      if (status === 409) {
        mark();
        return "already";
      }
    } catch { /* fall through */ }
    setToast(t("chat.actionError"));
    return "error";
  }, [t]);

  const hide = useCallback(async (id: string): Promise<boolean> => {
    try {
      const { status, json } = await postJson(`/v2/api/chat/messages/${encodeURIComponent(id)}/hide`);
      if (status === 200 && json?.ok) {
        setMsgs((cur) => cur.filter((m) => m.id !== id));
        return true;
      }
    } catch { /* fall through */ }
    setToast(t("chat.actionError"));
    return false;
  }, [t]);

  const showSkeleton = useShowSkeleton(phase === "loading" || (phase === "ready" && !loaded && !reconnecting));
  const todayKey = dayKeyFmt.format(new Date());
  const current = channels.find((c) => c.id === channelId) ?? null;

  // ── render ──
  if (phase === "error") {
    return (
      <div className="flex-1 p-4">
        <div className="max-w-md border border-[var(--card-border)] bg-[var(--surface)] rounded-xl px-4 py-3 space-y-2" role="alert">
          <p className="m-0 text-sm font-medium text-danger-ink">{t("chat.loadError")}</p>
          <button type="button" onClick={() => { setPhase("loading"); void loadChannels(true); }}
            className={`min-h-[44px] px-4 rounded-lg border border-border bg-surface text-sm font-semibold text-text cursor-pointer hover:bg-[var(--ghost-bg)] ${FOCUS}`}>
            {t("chat.retry")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 w-full max-w-4xl mx-auto flex flex-col bg-[var(--bg)] md:border-x border-[var(--card-border)]" data-testid="chat-board">
      {toast && (
        <div role="status" aria-live="polite"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-lg text-sm font-medium pointer-events-none bg-[var(--success-bg)] text-[var(--success-text)]"
          data-testid="chat-toast">
          {toast}
        </div>
      )}

      <ChatAckModal isOpen={phase === "ack"} busy={ackBusy} error={ackError} onAgree={agree} />

      {/* Channel tabs: a 3-up segmented control on phones (labels may wrap to two lines), inline on wider screens. */}
      <div className="shrink-0 border-b border-[var(--card-border)] bg-[var(--surface)] px-2 py-2">
        {phase === "loading" && showSkeleton ? (
          <SkelRegion label={t("chat.loading")} className="grid grid-cols-3 gap-1.5">
            {[0, 1, 2].map((i) => <SkelBar key={i} h={44} className="rounded-lg" />)}
          </SkelRegion>
        ) : (
          <div role="tablist" aria-label={t("chat.channels")} className="grid grid-cols-3 sm:flex gap-1.5" data-testid="chat-tabs">
            {channels.map((c) => {
              const selected = c.id === channelId;
              const name = channelName(c);
              return (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-label={c.unread > 0 ? `${name}, ${t("chat.unreadN").replace("{n}", String(c.unread))}` : name}
                  onClick={() => { if (!selected) setChannelId(c.id); }}
                  disabled={phase !== "ready"}
                  data-testid={`chat-tab-${c.id}`}
                  className={`min-h-[44px] min-w-0 inline-flex items-center justify-center gap-1.5 px-2 sm:px-4 rounded-lg text-[13px] sm:text-sm font-semibold leading-tight text-center cursor-pointer disabled:cursor-default border ${FOCUS} ${
                    selected
                      ? "bg-[var(--primary-bg)] text-[var(--primary-text)] border-transparent"
                      : "bg-[var(--surface)] text-text border-[var(--card-border)] hover:bg-[var(--ghost-bg)]"
                  }`}
                >
                  <span className="min-w-0 break-words">{name}</span>
                  {c.unread > 0 && (
                    <span
                      aria-hidden="true"
                      data-testid={`chat-tab-unread-${c.id}`}
                      className={`shrink-0 min-w-[20px] h-5 px-1.5 rounded-full text-[11px] leading-5 font-mono tabular-nums ${
                        selected ? "bg-[var(--surface)] text-text" : "bg-[var(--primary-bg)] text-[var(--primary-text)]"
                      }`}
                    >
                      {c.unread > 99 ? "99+" : c.unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Permanent monitoring strip — never dismissible. */}
      <div className="shrink-0 flex items-center gap-2 px-3 py-1.5 border-b border-[var(--card-border)] bg-[var(--surface-2)] text-[13px] text-muted" data-testid="chat-monitor-strip">
        <Eye size={14} aria-hidden="true" className="shrink-0" />
        <span>{t("chat.monitored")}</span>
      </div>

      {/* Message list */}
      <div className="relative flex-1 min-h-0">
        <div ref={listRef} onScroll={onScroll} className="h-full overflow-y-auto overflow-x-hidden px-3 pb-3" data-testid="chat-list" aria-live="polite" aria-relevant="additions">
          {phase === "ready" && loaded && (
            <div className="pt-2 flex justify-center">
              {hasOlder ? (
                <button type="button" onClick={loadOlder} disabled={loadingOlder} data-testid="chat-load-older"
                  className={`min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-lg border border-[var(--card-border)] bg-[var(--surface)] text-sm font-medium text-text cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-60 ${FOCUS}`}>
                  <ChevronUp size={16} aria-hidden="true" />
                  {loadingOlder ? t("chat.loadingOlder") : t("chat.loadOlder")}
                </button>
              ) : msgs.length > 0 ? (
                <span className="py-2 text-[12px] text-muted">{t("chat.noOlder")}</span>
              ) : null}
            </div>
          )}

          {showSkeleton && phase !== "loading" && msgs.length === 0 && (
            <SkelRegion label={t("chat.loading")} className="pt-3 space-y-3">
              {[60, 40, 75, 50, 35].map((w, i) => (
                <div key={i} className={`flex ${i % 3 === 1 ? "justify-end" : "justify-start"}`}>
                  <SkelBar w={`${w}%`} h={44} className="rounded-xl" />
                </div>
              ))}
            </SkelRegion>
          )}

          {phase === "ready" && loaded && msgs.length === 0 && (
            <div className="py-12 px-4 flex flex-col items-center gap-2 text-center" data-testid="chat-empty">
              <MessagesSquare size={28} aria-hidden="true" className="text-muted" />
              <p className="m-0 text-[15px] text-muted">
                {t("chat.empty").replace("{channel}", current ? channelName(current) : "")}
              </p>
            </div>
          )}

          {msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const grouped =
              !!prev && prev.author_name === m.author_name && prev.mine === m.mine &&
              parseTs(m.created_at).getTime() - parseTs(prev.created_at).getTime() <= GROUP_MS;
            return (
              <ChatMessageRow
                key={m.id}
                msg={m}
                showHeader={!grouped}
                timeLabel={timeLabel(m.created_at, todayKey)}
                isAdmin={isAdmin}
                menuOpen={openMenuId === m.id}
                onMenuOpen={(open) => setOpenMenuId(open ? m.id : null)}
                onReport={(reason) => report(m.id, reason)}
                onHide={() => hide(m.id)}
              />
            );
          })}
        </div>

        {reconnecting && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-[12px] font-medium" role="status" data-testid="chat-reconnecting">
            <WifiOff size={13} aria-hidden="true" />
            {t("chat.reconnecting")}
          </div>
        )}

        {showPill && (
          <button type="button" onClick={jumpToBottom} data-testid="chat-new-pill"
            className={`absolute bottom-3 left-1/2 -translate-x-1/2 min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-full bg-[var(--primary-bg)] text-[var(--primary-text)] text-sm font-semibold cursor-pointer hover:opacity-90 ${FOCUS}`}
            style={{ boxShadow: "var(--shadow-md)" }}>
            {t("chat.newMessages")}
            <ArrowDown size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      <ChatComposer
        value={text}
        onChange={setText}
        onSend={send}
        sending={sending}
        notice={notice}
        disabled={phase !== "ready"}
      />
    </div>
  );
}
