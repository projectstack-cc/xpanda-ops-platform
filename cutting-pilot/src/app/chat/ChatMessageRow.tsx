"use client";
// src/app/chat/ChatMessageRow.tsx — chat-03
// One message: author + ET time header (collapsed for a same-author run within 5 min), plain-text body
// (React text node — never HTML; line breaks kept; long words wrap), mine right / others left.
// The ⋯ button opens a small inline menu (not a modal; closes on an outside click):
//   Report (others' messages) → inline optional reason + Send report;  Hide (own, or any for the real Admin) → inline confirm.
import { useEffect, useRef, useState } from "react";
import { Ellipsis, EyeOff, Flag } from "lucide-react";
import { useLang } from "@/components/lang";

export interface ChatMessage {
  id: string;
  body: string;
  author_name: string;
  created_at: string;
  mine: boolean;
  reported_by_me: boolean;
}

export type ReportOutcome = "ok" | "already" | "error";

interface Props {
  msg: ChatMessage;
  showHeader: boolean;
  timeLabel: string;
  isAdmin: boolean;
  menuOpen: boolean;
  onMenuOpen: (open: boolean) => void;
  onReport: (reason: string) => Promise<ReportOutcome>;
  onHide: () => Promise<boolean>;
}

const REASON_MAX = 200;
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const BTN = `min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 rounded-lg text-sm font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`;

export default function ChatMessageRow({ msg, showHeader, timeLabel, isAdmin, menuOpen, onMenuOpen, onReport, onHide }: Props) {
  const { t } = useLang();
  const [mode, setMode] = useState<"menu" | "report" | "hide">("menu");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Report stays offered after reporting: a repeat comes back 409 and just keeps the "Reported" tag.
  const canReport = !msg.mine;
  const canHide = msg.mine || isAdmin;
  const hasActions = canReport || canHide;

  // Closing the menu resets it to the plain menu.
  useEffect(() => {
    if (!menuOpen) {
      setMode("menu");
      setReason("");
    }
  }, [menuOpen]);

  // Outside click closes the menu / inline form.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onMenuOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, onMenuOpen]);

  async function sendReport() {
    setBusy(true);
    const r = await onReport(reason.trim());
    setBusy(false);
    if (r !== "error") onMenuOpen(false);
  }

  async function confirmHide() {
    setBusy(true);
    const ok = await onHide();
    setBusy(false);
    if (ok) onMenuOpen(false);
  }

  const side = msg.mine ? "items-end" : "items-start";
  const bubble = msg.mine
    ? "bg-[var(--accent-soft)] border-[var(--card-border)]"
    : "bg-[var(--surface)] border-[var(--card-border)]";

  return (
    <div ref={rootRef} className={`flex flex-col ${side} ${showHeader ? "mt-3" : "mt-1"}`} data-testid="chat-msg" data-id={msg.id}>
      {showHeader && (
        <div className={`flex items-baseline gap-2 px-1 mb-0.5 text-[13px] ${msg.mine ? "flex-row-reverse" : ""}`}>
          <span className="font-semibold text-text" data-testid="chat-msg-author">{msg.mine ? t("chat.you") : msg.author_name}</span>
          <span className="font-mono tabular-nums text-muted">{timeLabel}</span>
        </div>
      )}
      <div className={`flex items-start gap-1 max-w-[88%] sm:max-w-[75%] ${msg.mine ? "flex-row-reverse" : ""}`}>
        <div className={`min-w-0 rounded-xl border px-3 py-2 ${bubble}`}>
          <p className="m-0 text-[15px] leading-snug text-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]" data-testid="chat-msg-body">
            {msg.body}
          </p>
          {msg.reported_by_me && (
            <span className="mt-1 inline-flex items-center gap-1 text-[12px] text-muted" data-testid="chat-reported-tag">
              <Flag size={12} aria-hidden="true" />
              {t("chat.reportedTag")}
            </span>
          )}
        </div>
        {hasActions && (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => onMenuOpen(!menuOpen)}
              aria-label={t("chat.actions")}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              data-testid="chat-msg-actions"
              className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-muted hover:text-text hover:bg-[var(--ghost-bg)] cursor-pointer ${FOCUS}`}
            >
              <Ellipsis size={18} aria-hidden="true" />
            </button>
            {menuOpen && mode === "menu" && (
              <div
                role="menu"
                className={`absolute z-20 top-full mt-1 ${msg.mine ? "right-0" : "left-0"} min-w-[160px] rounded-lg border border-[var(--card-border)] bg-[var(--surface)] p-1`}
                style={{ boxShadow: "var(--shadow-md)" }}
              >
                {canReport && (
                  <button type="button" role="menuitem" onClick={() => setMode("report")} data-testid="chat-menu-report"
                    className={`${BTN} w-full justify-start font-medium text-text bg-transparent hover:bg-[var(--ghost-bg)]`}>
                    <Flag size={16} aria-hidden="true" className="text-muted" />
                    {t("chat.report")}
                  </button>
                )}
                {canHide && (
                  <button type="button" role="menuitem" onClick={() => setMode("hide")} data-testid="chat-menu-hide"
                    className={`${BTN} w-full justify-start font-medium text-text bg-transparent hover:bg-[var(--ghost-bg)]`}>
                    <EyeOff size={16} aria-hidden="true" className="text-muted" />
                    {t("chat.hide")}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {menuOpen && mode === "report" && (
        <div className="mt-2 w-full max-w-[min(100%,26rem)] rounded-lg border border-[var(--card-border)] bg-[var(--surface)] p-3 space-y-2" data-testid="chat-report-form">
          <label className="block text-[13px] font-semibold text-text" htmlFor={`chat-reason-${msg.id}`}>
            {t("chat.reportReason")}
          </label>
          <input
            id={`chat-reason-${msg.id}`}
            type="text"
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
            className={`w-full min-h-[44px] rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 text-[15px] text-text ${FOCUS}`}
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => onMenuOpen(false)} className={`${BTN} border border-border bg-surface text-text hover:bg-[var(--ghost-bg)]`}>
              {t("chat.cancel")}
            </button>
            <button type="button" onClick={sendReport} disabled={busy} data-testid="chat-send-report"
              className={`${BTN} bg-[var(--primary-bg)] text-[var(--primary-text)] hover:opacity-90`}>
              {t("chat.sendReport")}
            </button>
          </div>
        </div>
      )}

      {menuOpen && mode === "hide" && (
        <div className="mt-2 w-full max-w-[min(100%,26rem)] rounded-lg border border-[var(--card-border)] bg-[var(--surface)] p-3 space-y-2" data-testid="chat-hide-confirm">
          <p className="m-0 text-[15px] text-text">{t("chat.hideConfirm")}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => onMenuOpen(false)} className={`${BTN} border border-border bg-surface text-text hover:bg-[var(--ghost-bg)]`}>
              {t("chat.cancel")}
            </button>
            <button type="button" onClick={confirmHide} disabled={busy} data-testid="chat-hide-yes"
              className={`${BTN} bg-[var(--danger-bg)] text-[var(--danger-text)] hover:opacity-90`}>
              {t("chat.hideYes")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
