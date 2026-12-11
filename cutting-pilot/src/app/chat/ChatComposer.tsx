"use client";
// src/app/chat/ChatComposer.tsx — chat-03
// Auto-growing textarea (1–6 rows) + live "n / CHAT_BODY_MAX" counter + Send. Desktop: Enter sends, Shift+Enter is a
// new line. Touch (coarse pointer): Enter is a new line and only the button sends. The text stays in the box on any
// failure (a blocked send must be reworded, not retyped); the parent clears it only on success.
import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { useLang } from "@/components/lang";
import { CHAT_BODY_MAX } from "@/lib/chat/constants";

export type ComposerNotice = { kind: "danger" | "warn"; text: string } | null;

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  notice: ComposerNotice;
  disabled?: boolean;
}

const LINE_PX = 22;
const MAX_ROWS = 6;
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

/** Same count the server enforces: zero-width stripped, trimmed, code points. */
export function bodyLength(v: string): number {
  return Array.from(v.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim()).length;
}

export default function ChatComposer({ value, onChange, onSend, sending, notice, disabled = false }: Props) {
  const { t } = useLang();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [coarse, setCoarse] = useState(false);

  useEffect(() => {
    try {
      setCoarse(window.matchMedia("(pointer: coarse)").matches);
    } catch {
      setCoarse(false);
    }
  }, []);

  // Auto-grow between 1 and 6 rows.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const max = LINE_PX * MAX_ROWS + 18;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, [value]);

  const n = bodyLength(value);
  const over = n > CHAT_BODY_MAX;
  const canSend = !disabled && !sending && n > 0 && !over;

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || e.shiftKey || coarse || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (canSend) onSend();
  }

  return (
    <div className="shrink-0 border-t border-[var(--card-border)] bg-[var(--surface)] px-3 py-2 space-y-1.5" data-testid="chat-composer">
      {notice && (
        <p
          role="alert"
          data-testid="chat-notice"
          className={`m-0 rounded-lg border px-3 py-2 text-sm font-medium ${
            notice.kind === "danger"
              ? "border-[var(--danger-soft-border)] bg-[var(--danger-soft-bg)] text-danger-ink"
              : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]"
          }`}
        >
          {notice.text}
        </p>
      )}
      <div className="flex items-end gap-2">
        <label htmlFor="chat-input" className="sr-only">{t("chat.composer.label")}</label>
        <textarea
          id="chat-input"
          ref={ref}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={t("chat.composer.placeholder")}
          aria-describedby="chat-counter"
          data-testid="chat-input"
          className={`flex-1 min-w-0 min-h-[44px] resize-none rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-[10px] text-[15px] leading-[22px] text-text placeholder:text-muted ${FOCUS}`}
        />
        <button
          type="button"
          onClick={onSend}
          disabled={!canSend}
          aria-busy={sending}
          data-testid="chat-send"
          className={`min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center gap-1.5 px-4 rounded-lg bg-[var(--primary-bg)] text-[var(--primary-text)] text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`}
        >
          <Send size={16} aria-hidden="true" />
          <span className="hidden sm:inline">{sending ? t("chat.sending") : t("chat.send")}</span>
          <span className="sr-only sm:hidden">{sending ? t("chat.sending") : t("chat.send")}</span>
        </button>
      </div>
      <div className="flex justify-between gap-2 px-1 text-[12px]">
        <span className={over ? "text-danger-ink" : "text-muted"}>{over ? t("chat.tooLong") : ""}</span>
        <span id="chat-counter" data-testid="chat-counter" className={`font-mono tabular-nums ${over ? "text-danger-ink font-semibold" : "text-muted"}`}>
          {t("chat.counter").replace("{n}", String(n)).replace("{max}", String(CHAT_BODY_MAX))}
        </span>
      </div>
    </div>
  );
}
