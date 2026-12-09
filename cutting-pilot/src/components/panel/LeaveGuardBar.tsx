"use client";
// src/components/panel/LeaveGuardBar.tsx
// lgx-c-01 — the "Discard unsaved changes?" bar (jbr-02's leave guard), moved unchanged out of
// OrderPanel. Pass it as <SidePanel banner>.
import { linkBtn } from "./parts";

export default function LeaveGuardBar({ onDiscard, onKeep }: { onDiscard: () => void; onKeep: () => void }) {
  return (
    <div
      role="alert"
      className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--warn-border)] bg-[var(--warn-bg)] px-5 py-2 text-sm font-semibold text-[var(--warn-text)]"
    >
      <span className="flex-1 min-w-[10rem]">Discard unsaved changes?</span>
      <button type="button" onClick={onDiscard} className={`${linkBtn} text-[var(--warn-text)] underline`}>
        Discard
      </button>
      <button type="button" onClick={onKeep} className={`${linkBtn} text-[var(--warn-text)] underline`}>
        Keep editing
      </button>
    </div>
  );
}
