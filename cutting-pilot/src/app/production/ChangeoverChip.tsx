"use client";
// chk-01: how a saved changeover checklist is shown — a "Checked" chip with who ticked it, when (ET)
// and what changed. Also the change wording shared with the checklist modal.
import { useLang } from "@/components/lang";
import { formatEtClock } from "@/lib/etDateTime";
import { expansionChange, type ChangeoverKind } from "@/lib/productionChangeover";

type T = (key: string) => string;

// "BF295 1.0 → BF295 1.25", "1.0 RC → 1.5 V", "Height 48 → 58 in".
export function changeText(t: T, kind: ChangeoverKind, from: string | null | undefined, to: string | null | undefined): string {
  if (kind === "expansion") return expansionChange(from, to);
  if (kind === "molding_size") {
    return t("production.changeover.heightTitle").replace("{from}", from ?? "—").replace("{to}", to ?? "—");
  }
  return `${from ?? "—"} → ${to ?? "—"}`;
}

// Kind names for History ("Block type + Mold height"), from the space-separated list.
export function kindsText(t: T, kinds: string | null | undefined): string {
  const order: ChangeoverKind[] = ["expansion", "molding_type", "molding_size"];
  const have = new Set((kinds ?? "").split(/\s+/).filter(Boolean));
  return order.filter((k) => have.has(k)).map((k) => t(`production.changeover.kind.${k}`)).join(" + ");
}

export default function ChangeoverChip({ by, at, change }: { by: string | null | undefined; at: string | null | undefined; change: string }) {
  const { t } = useLang();
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-sans font-normal">
      <span className="px-1.5 py-0.5 rounded-full border border-border bg-[var(--success-bg)] text-[var(--success-text)] font-semibold">
        {t("production.changeover.chip")}
      </span>
      <span className="text-text whitespace-nowrap">
        {by || "—"} · <span className="font-mono tabular-nums">{formatEtClock(at) ?? "—"}</span>
      </span>
      {change && <span className="text-muted whitespace-normal">{change}</span>}
    </span>
  );
}
