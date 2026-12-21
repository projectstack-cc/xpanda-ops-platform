"use client";
// Complete modal for the chunk board. cc: inv-02 — no block IDs any more; blocks are counted one at a
// time with Deduct inventory, so Complete shows the deducted count. With none deducted it asks "No
// blocks were deducted for this assignment. Complete anyway?" and allows it. Over-target stays an info
// note. hc: plain confirm, counts stay.
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import type { Board } from "./ChunkBoard";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  variant: Board;
  label: string;
  qtyDone?: number;
  targetChunks?: number;
  sizeText?: string | null;
  /** inv-02: block deductions (not undone) on the assignment. */
  deducted?: number;
  /** cc-tally-01: the run's advisory tally (cc only). */
  runTally?: number;
  onSubmit: () => void;
  acting: boolean;
}

export default function ChunkCompleteModal({
  isOpen,
  onClose,
  variant,
  label,
  qtyDone,
  targetChunks,
  sizeText,
  deducted = 0,
  runTally = 0,
  onSubmit,
  acting,
}: Props) {
  const { t } = useLang();
  const done = qtyDone ?? 0;
  const target = targetChunks ?? 0;
  const over = target > 0 ? done - target : 0;
  const noneDeducted = variant === "cc" && deducted === 0;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={variant === "hc" ? "Complete run" : `Complete — ${label}`}>
      <div className="space-y-4">
        {variant === "cc" ? (
          <div>
            {sizeText && <p className="-mt-2 mb-3 text-sm text-muted">{sizeText}</p>}
            {/* cc-tally-01: the run's advisory tally (inv-02: blocks are counted by Deduct inventory). */}
            {runTally > 0 && (
              <p className="mb-3 text-sm text-text">
                You tallied <strong className="font-mono tabular-nums">{runTally}</strong> this run
              </p>
            )}
            {noneDeducted ? (
              <p role="note" className="rounded border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] px-3 py-2 text-sm font-semibold">
                {t("deduct.complete.noneTitle")}
              </p>
            ) : (
              <p className="text-sm text-text tabular-nums">{t("deduct.complete.count").replace("{n}", String(deducted))}</p>
            )}
            <p className="mt-1.5 text-xs text-muted tabular-nums">
              {target > 0 ? `So far: ${done} of ${target}` : `So far: ${done}`}
            </p>
            {over > 0 && (
              <p
                role="status"
                className="mt-2 rounded border border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-text)] px-3 py-2 text-xs tabular-nums"
              >
                That&apos;s {over} over the {target} assigned.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-text">
            Complete just ends your run on <span className="font-semibold">{label}</span> —
            counts stay.
          </p>
        )}

        <div className="flex gap-2 justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={acting}
            onClick={onSubmit}
            className="min-h-[44px] px-4 py-2 bg-[var(--success-bg)] text-[var(--success-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {acting ? "Saving…" : noneDeducted ? t("deduct.complete.anyway") : "Complete"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
