"use client";
// src/components/board/StatusChipMenu.tsx
// jbr-01 — the order panel's status chip: the board's status badge as a button that opens a small
// menu of statusOptionsFor(). Saves instantly through useJobStatus (same rules as JobQuickEdit).
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Lock } from "lucide-react";
import { JobStatusBadge } from "./badges";
import { statusOptionsFor } from "@/lib/board/statusOptions";
import { useJobStatus } from "@/lib/board/useJobStatus";

interface StatusChipMenuProps {
  jobId: string;
  status: string;
  canChangeStatus: boolean;
  readOnly: boolean;
  onSaved: (status: string) => void;
  /** jbr-04: which edge the menu lines up with (board rows/cards sit at the right edge). */
  align?: "left" | "right";
}

export default function StatusChipMenu({ jobId, status, canChangeStatus, readOnly, onSaved, align = "left" }: StatusChipMenuProps) {
  const { value, saving, error, disabled, lockedReason, changeStatus } = useJobStatus({ jobId, status, canChangeStatus, onSaved });
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const locked = disabled || readOnly;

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

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={locked || saving}
        title={locked ? lockedReason ?? "Archived and shipped orders are view-only." : undefined}
        aria-label={`Status: ${value.replace(/_/g, " ")}`}
        aria-expanded={open}
        className={`inline-flex items-center gap-1 min-h-[44px] min-w-[44px] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] ${
          locked ? "cursor-not-allowed" : "cursor-pointer"
        }`}
      >
        <JobStatusBadge status={value} />
        {locked ? (
          <Lock size={12} className="text-muted" aria-hidden="true" />
        ) : (
          <ChevronDown size={14} className="text-muted" aria-hidden="true" />
        )}
        {saving && <span className="text-xs text-muted">Saving…</span>}
      </button>
      {open && !locked && (
        <ul
          aria-label="Change status"
          className={`absolute ${align === "right" ? "right-0" : "left-0"} top-full z-10 w-48 rounded-lg border border-[var(--card-border)] bg-surface py-1`}
          style={{ boxShadow: "var(--shadow-md)" }}
        >
          {statusOptionsFor(status).map((o) => (
            <li key={o.value}>
              <button
                type="button"
                aria-current={o.value === value ? "true" : undefined}
                onClick={() => {
                  setOpen(false);
                  if (o.value !== value) void changeStatus(o.value);
                }}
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
