"use client";
// src/app/chat/ChatAckModal.tsx — chat-03
// One-time monitoring acknowledgement (POST /v2/api/chat/ack). Not dismissible: no X, no Escape, no backdrop —
// the only ways out are "I understand" and "Leave" (a link home). Channel content isn't fetched until acknowledged.
import { Eye, MessageSquareWarning, Archive, Flag } from "lucide-react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";

interface Props {
  isOpen: boolean;
  busy: boolean;
  error: boolean;
  onAgree: () => void;
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2";

export default function ChatAckModal({ isOpen, busy, error, onAgree }: Props) {
  const { t } = useLang();
  const points: { icon: typeof Eye; key: string }[] = [
    { icon: Eye, key: "chat.ack.seen" },
    { icon: Archive, key: "chat.ack.kept" },
    { icon: MessageSquareWarning, key: "chat.ack.rules" },
    { icon: Flag, key: "chat.ack.report" },
  ];
  return (
    <Modal isOpen={isOpen} onClose={() => {}} title={t("chat.ack.title")} dismissible={false}>
      <ul className="m-0 p-0 list-none space-y-3" data-testid="chat-ack-points">
        {points.map(({ icon: Icon, key }) => (
          <li key={key} className="flex items-start gap-3 text-[15px] leading-snug text-text">
            <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
            <span>{t(key)}</span>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="m-0 text-sm text-danger-ink">
          {t("chat.ack.error")}
        </p>
      )}
      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
        <a
          href="/v2/"
          data-testid="chat-ack-leave"
          className={`min-h-[44px] inline-flex items-center justify-center px-4 rounded-lg border border-border bg-surface text-text text-sm font-semibold no-underline cursor-pointer hover:bg-[var(--ghost-bg)] ${FOCUS}`}
        >
          {t("chat.ack.leave")}
        </a>
        <button
          type="button"
          onClick={onAgree}
          disabled={busy}
          data-testid="chat-ack-agree"
          className={`min-h-[44px] inline-flex items-center justify-center px-4 rounded-lg bg-[var(--primary-bg)] text-[var(--primary-text)] text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`}
        >
          {t("chat.ack.agree")}
        </button>
      </div>
    </Modal>
  );
}
