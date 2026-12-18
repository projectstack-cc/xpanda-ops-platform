"use client";
// chk-01: the changeover checklist. Required — Confirm and save stays disabled until every box is
// ticked, and it closes only from its own buttons. The parent resends the same row with the items.
import { useEffect, useState } from "react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { BTN_GHOST, BTN_PRIMARY } from "./ui";

export interface ChangeoverItem {
  key: string;
  label: string;
  value: string;
}

interface Props {
  isOpen: boolean;
  change: string; // "1.0 RC → 1.5 V · Height 48 → 58 in"
  items: ChangeoverItem[];
  acting: boolean;
  onConfirm: (keys: string[]) => void;
  onCancel: () => void;
}

export default function ChangeoverModal({ isOpen, change, items, acting, onConfirm, onCancel }: Props) {
  const { t } = useLang();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const itemKey = items.map((i) => i.key).join("|");

  // Every opening (and every new set of items) starts unticked.
  useEffect(() => {
    setTicked(new Set());
  }, [isOpen, itemKey, change]);

  const allTicked = items.length > 0 && items.every((i) => ticked.has(i.key));

  function toggle(key: string) {
    setTicked((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <Modal isOpen={isOpen} onClose={onCancel} title={t("production.changeover.title")} dismissible={false}>
      <p className="text-lg font-semibold text-text break-words">{change}</p>
      <p className="text-sm text-muted">{t("production.changeover.hint")}</p>
      <div className="flex flex-col gap-2">
        {items.map((item) => {
          const on = ticked.has(item.key);
          return (
            <label
              key={item.key}
              className={[
                "flex items-center gap-3 min-h-[56px] px-3 py-2 rounded border cursor-pointer select-none",
                "focus-within:ring-2 focus-within:ring-[var(--accent)]",
                on ? "border-[var(--brand)] bg-[var(--ghost-bg)]" : "border-border bg-bg",
              ].join(" ")}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={() => toggle(item.key)}
                className="w-7 h-7 shrink-0 cursor-pointer accent-[var(--brand)] focus-visible:outline-none"
              />
              <span className="flex flex-col min-w-0">
                <span className="text-base font-semibold text-text">{item.label}</span>
                <span className="text-sm text-muted break-words">{item.value}</span>
              </span>
            </label>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2 justify-end pt-1">
        <button type="button" onClick={onCancel} disabled={acting} className={BTN_GHOST}>
          {t("production.common.cancel")}
        </button>
        <button
          type="button"
          disabled={acting || !allTicked}
          onClick={() => onConfirm(items.map((i) => i.key))}
          className={BTN_PRIMARY}
        >
          {acting ? t("production.changeover.saving") : t("production.changeover.confirm")}
        </button>
      </div>
    </Modal>
  );
}
