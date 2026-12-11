"use client";
// src/components/admin/ChatAdminTab.tsx — chat-04
// Admin → Chat (real admin only; computeAdminAccess `chat: real`). Sub-tabs Messages · Blocked · Reports (n open) ·
// Filter words, remembered in ?tab=chat&chat=<sub> via history.replaceState (like the parent's ?tab=). Without a
// ?chat= param it opens on Reports when any are open, otherwise Messages. English-only, like the rest of /v2/admin.
// Panels live in components/admin/chat/. API: /v2/api/chat/admin/* (chat-02), plus the existing hide route.
import { useEffect, useState } from "react";
import MessagesPanel from "./chat/MessagesPanel";
import BlockedPanel from "./chat/BlockedPanel";
import ReportsPanel from "./chat/ReportsPanel";
import TermsPanel from "./chat/TermsPanel";
import { chatApi } from "./chat/shared";

export type ChatSub = "messages" | "blocked" | "reports" | "terms";
const SUBS: ChatSub[] = ["messages", "blocked", "reports", "terms"];

interface Props {
  adminName: string;
  /** Open-report count from the parent (null until loaded). */
  openReports: number | null;
  onReportsChanged: () => void;
}

function readSubParam(): ChatSub | null {
  try {
    const v = new URLSearchParams(window.location.search).get("chat");
    return SUBS.includes(v as ChatSub) ? (v as ChatSub) : null;
  } catch {
    return null;
  }
}

export default function ChatAdminTab({ adminName, openReports, onReportsChanged }: Props) {
  const [sub, setSubState] = useState<ChatSub | null>(null);
  const [channels, setChannels] = useState<{ id: string; name: string }[]>([]);
  const [toastMsg, setToastMsg] = useState<{ msg: string; ok: boolean } | null>(null);

  // Initial sub-tab: ?chat= wins; otherwise Reports when any are open, else Messages (waits for the count).
  useEffect(() => {
    if (sub !== null) return;
    const fromUrl = readSubParam();
    if (fromUrl) setSubState(fromUrl);
    else if (openReports !== null) setSubState(openReports > 0 ? "reports" : "messages");
  }, [sub, openReports]);

  useEffect(() => {
    void (async () => {
      const r = await chatApi<{ channels: { id: string; name: string }[] }>("GET", "/v2/api/chat/channels");
      if (r.ok) setChannels(r.data.channels.map((c) => ({ id: c.id, name: c.name })));
    })();
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const id = setTimeout(() => setToastMsg(null), 3000);
    return () => clearTimeout(id);
  }, [toastMsg]);

  const toast = (msg: string, ok = true) => setToastMsg({ msg, ok });

  const setSub = (s: ChatSub) => {
    setSubState(s);
    window.history.replaceState(null, "", `/v2/admin?tab=chat&chat=${s}`);
  };

  const label = (s: ChatSub) =>
    s === "messages" ? "Messages" : s === "blocked" ? "Blocked" : s === "terms" ? "Filter words" : `Reports${openReports ? ` (${openReports} open)` : ""}`;

  return (
    <div data-testid="chat-admin-tab">
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          data-testid="chat-admin-toast"
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded text-sm font-medium pointer-events-none ${
            toastMsg.ok ? "bg-[var(--success-bg)] text-[var(--success-text)]" : "bg-[var(--danger-bg)] text-[var(--danger-text)]"
          }`}
        >
          {toastMsg.msg}
        </div>
      )}

      <div className="px-3 pt-3 space-y-2 border-b border-[var(--border)] pb-3">
        <div role="tablist" aria-label="Chat admin sections" className="flex flex-wrap gap-1.5" data-testid="chat-admin-subtabs">
          {SUBS.map((s) => {
            const active = s === sub;
            return (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSub(s)}
                data-testid={`chat-admin-sub-${s}`}
                className={`min-h-[44px] md:min-h-[36px] px-3 rounded border text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  active
                    ? "bg-[var(--primary-bg)] text-[var(--primary-text)] border-transparent"
                    : "bg-[var(--surface)] text-text border-[var(--border)] hover:bg-[var(--ghost-bg)]"
                }`}
              >
                {label(s)}
              </button>
            );
          })}
        </div>
        <p className="m-0 text-xs text-muted" data-testid="chat-admin-retention">
          Messages are kept 90 days. Reported messages, blocked attempts and reports are kept 1 year. Purge runs daily ~3 AM ET.
        </p>
      </div>

      {sub === "messages" && <MessagesPanel channels={channels} adminName={adminName} toast={toast} />}
      {sub === "blocked" && <BlockedPanel channels={channels} toast={toast} />}
      {sub === "reports" && <ReportsPanel channels={channels} adminName={adminName} toast={toast} onReportsChanged={onReportsChanged} />}
      {sub === "terms" && <TermsPanel toast={toast} />}
    </div>
  );
}
