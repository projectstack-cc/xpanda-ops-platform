"use client";
// src/components/board/PriorityChipMenu.tsx
// jbr-02 — the order panel's priority chip, built like StatusChipMenu: the PriorityBadge as a button
// that opens a menu of PRIORITY_CHOICES. Saves instantly (optimistic) through PUT /v2/api/board/:id
// with fromPriorityChoice(); reverts and shows the server's error on failure. Locked (no ▾) when the
// user can't edit the schedule or the order is view-only.
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { PriorityBadge } from "./badges";
import { PRIORITY_CHOICES, fromPriorityChoice, toPriorityChoice, type PriorityChoice } from "@/lib/priority";

interface PriorityChipMenuProps {
  jobId: string;
  priority: string | null;
  priorityLevel: number | null;
  canEdit: boolean;
  onSaved: (next: { priority: string; priority_level: number }) => void;
}

export default function PriorityChipMenu({ jobId, priority, priorityLevel, canEdit, onSaved }: PriorityChipMenuProps) {
  const saved = toPriorityChoice(priority, priorityLevel);
  const [value, setValue] = useState<PriorityChoice>(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setValue(saved);
  }, [saved]);

  // Outside tap / Escape close the menu only — never the panel.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function choose(next: PriorityChoice) {
    setOpen(false);
    if (next === value) return;
    const payload = fromPriorityChoice(next);
    setValue(next);
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/v2/api/board/${jobId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setValue(saved);
        setError(data?.error || "Couldn't save. Try again.");
        return;
      }
      onSaved(payload);
    } catch {
      setValue(saved);
      setError("Network error — couldn't reach the server.");
    } finally {
      setSaving(false);
    }
  }

  const shown = fromPriorityChoice(value);
  const label = PRIORITY_CHOICES.find((c) => c.value === value)?.label ?? "Normal";

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!canEdit || saving}
        title={canEdit ? undefined : "You can't change this order's priority."}
        aria-label={`Priority: ${label}`}
        aria-expanded={open}
        className={`inline-flex items-center gap-1 min-h-[44px] min-w-[44px] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] ${
          canEdit ? "cursor-pointer" : "cursor-default"
        }`}
      >
        <PriorityBadge priority={shown.priority} priorityLevel={shown.priority_level} />
        {canEdit && <ChevronDown size={14} className="text-muted" aria-hidden="true" />}
        {saving && <span className="text-xs text-muted">Saving…</span>}
      </button>
      {open && canEdit && (
        <ul
          aria-label="Change priority"
          className="absolute left-0 top-full z-10 w-44 rounded-lg border border-[var(--card-border)] bg-surface py-1"
          style={{ boxShadow: "var(--shadow-md)" }}
        >
          {PRIORITY_CHOICES.map((o) => (
            <li key={o.value}>
              <button
                type="button"
                aria-current={o.value === value ? "true" : undefined}
                onClick={() => void choose(o.value)}
                className="flex w-full items-center justify-between min-h-[44px] px-3 text-left text-sm text-text cursor-pointer hover:bg-[var(--ghost-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)]"
              >
                {o.label}
                {o.value === value && <Check size={14} className="text-muted" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-xs text-[var(--warn-text)]">
          {error}
        </p>
      )}
    </div>
  );
}
