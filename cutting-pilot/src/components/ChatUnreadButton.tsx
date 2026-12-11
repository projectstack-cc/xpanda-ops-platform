"use client";
// src/components/ChatUnreadButton.tsx — chat-03
// Header link to /v2/chat with the caller's unread total (GET /v2/api/chat/unread) as a count chip.
// Polls every 60 s while the tab is visible, and refetches when it becomes visible. Hidden chip at 0, "9+" cap.
// PlatformHeader renders it only for users who can see the Chat nav item, never on /v2/chat, never on autoHide TVs.
// Unread badge only: no push, no sound.
import { useCallback, useEffect, useState } from "react";
import { MessagesSquare } from "lucide-react";
import { useLang } from "@/components/lang";

const POLL_MS = 60_000;

export default function ChatUnreadButton({ className = "" }: { className?: string }) {
  const { t } = useLang();
  const [total, setTotal] = useState(0);

  const fetchUnread = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/chat/unread", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) setTotal(Number(json.total) || 0);
    } catch {
      /* keep the last count; the next tick retries */
    }
  }, []);

  useEffect(() => {
    void fetchUnread();
    const id = setInterval(() => { if (!document.hidden) void fetchUnread(); }, POLL_MS);
    const onVis = () => { if (!document.hidden) void fetchUnread(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchUnread]);

  const label = total > 0 ? t("chat.badgeAria").replace("{n}", String(total)) : t("chat.badgeAriaNone");

  return (
    <a
      href="/v2/chat"
      aria-label={label}
      title={label}
      data-testid="chat-unread-button"
      className={`relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-muted hover:text-text hover:bg-[var(--ghost-bg)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${className}`}
    >
      <MessagesSquare size={20} aria-hidden="true" />
      {total > 0 && (
        <span
          aria-hidden="true"
          data-testid="chat-unread-count"
          className="absolute top-1 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--primary-bg)] text-[var(--primary-text)] text-[11px] font-semibold font-mono tabular-nums leading-[18px] text-center"
        >
          {total > 9 ? "9+" : total}
        </span>
      )}
    </a>
  );
}
