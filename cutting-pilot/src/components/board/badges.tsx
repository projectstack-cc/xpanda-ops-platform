// src/components/board/badges.tsx
// Tokenized badges for the production board — priority and job status. Shared between the
// board table rows and the status-bucket modal rows so the two never drift.

const badgeBase =
  "inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap";

export type PriorityToneKey = "normal" | "elevated" | "high" | "critical" | "rush";

/** jbr-04: one place for a priority's name and colours — the badge and the Job Board row stripe. */
export function priorityTone(
  priority: string | null,
  priorityLevel: number | null,
): { key: PriorityToneKey; label: string; badgeCls: string; stripeCls: string } {
  if (priority === "rush") {
    return { key: "rush", label: "Rush", badgeCls: "bg-[var(--danger-bg)] text-[var(--danger-text)]", stripeCls: "bg-[var(--danger-bg)]" };
  }
  const level = priorityLevel ?? 0;
  if (level >= 3) {
    return { key: "critical", label: "Critical", badgeCls: "bg-[var(--danger-bg)] text-[var(--danger-text)]", stripeCls: "bg-[var(--danger-bg)]" };
  }
  if (level === 2) {
    return {
      key: "high",
      label: "High",
      badgeCls: "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]",
      stripeCls: "bg-[var(--warn-text)]",
    };
  }
  if (level === 1) {
    return {
      key: "elevated",
      label: "Elevated",
      badgeCls: "bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)]",
      stripeCls: "bg-[var(--info-text)]",
    };
  }
  return { key: "normal", label: "Normal", badgeCls: "border border-[var(--border)] text-[var(--text-hint)]", stripeCls: "bg-transparent" };
}

export function PriorityBadge({
  priority,
  priorityLevel,
}: {
  priority: string | null;
  priorityLevel: number | null;
}) {
  const t = priorityTone(priority, priorityLevel);
  return <span className={`${badgeBase} ${t.badgeCls}`}>{t.label}</span>;
}

export const STATUS_VARIANTS: Record<string, { label: string; cls: string }> = {
  not_started: { label: "Not started", cls: "border border-[var(--border)] text-[var(--text-hint)]" },
  in_production: {
    label: "In production",
    cls: "bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)]",
  },
  done: { label: "Done", cls: "bg-[var(--success-bg)] text-[var(--success-text)]" },
  loading: {
    label: "Loading",
    cls: "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]",
  },
  shipped: { label: "Shipped", cls: "bg-[var(--ghost-bg)] text-[var(--text-muted)] border border-[var(--border)]" },
};

export function JobStatusBadge({ status }: { status: string }) {
  const v = STATUS_VARIANTS[status] ?? { label: status, cls: "border border-[var(--border)] text-[var(--text-hint)]" };
  return <span className={`${badgeBase} ${v.cls}`}>{v.label}</span>;
}
