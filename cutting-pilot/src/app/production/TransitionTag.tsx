"use client";
// mold-01: how a saved transition block is marked wherever blocks are listed — chip, "from 1.0 RC",
// usable state and note. Renders nothing for a good block.
import { useLang } from "@/components/lang";
import type { TransitionRow } from "./TransitionFields";

export default function TransitionTag({ row }: { row: TransitionRow }) {
  const { t } = useLang();
  if (row.transition !== 1) return null;
  const state =
    row.transition_usable === 1
      ? { key: "production.transition.usable", cls: "text-[var(--success-ink)]" }
      : row.transition_usable === 0
        ? { key: "production.transition.notUsable", cls: "text-[var(--danger-ink)]" }
        : { key: "production.transition.undecided", cls: "text-muted" };
  return (
    <span className="inline-flex flex-col items-start gap-0.5 font-sans font-normal">
      <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
        <span className="px-1.5 py-0.5 rounded-full border border-border bg-[var(--ghost-bg)] text-text font-semibold">
          {t("production.transition.chip")}
        </span>
        <span className="text-text">
          {t("production.transition.from")} {row.transition_from ?? "—"}
        </span>
        <span aria-hidden="true">·</span>
        <span className={`font-semibold ${state.cls}`}>{t(state.key)}</span>
      </span>
      {row.transition_note && (
        <span className="max-w-[18rem] whitespace-normal break-words text-xs text-muted">{row.transition_note}</span>
      )}
    </span>
  );
}
