"use client";
// Stop modal for the chunk board. cc: inv-02 — no block IDs any more (blocks are counted one at a time
// with Deduct inventory); Stop just ends the run. hc (hc-01): no counts either; the floor is counted at
// the end of the shift (End-of-shift count on the Hole Cutter tab).
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import type { Board } from "./ChunkBoard";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  variant: Board;
  label: string;
  sizeText?: string | null;
  /** cc-tally-01: the run's advisory tally (cc only). */
  runTally?: number;
  onSubmit: () => void;
  acting: boolean;
}

export default function ChunkStopModal({
  isOpen,
  onClose,
  variant,
  label,
  sizeText,
  runTally = 0,
  onSubmit,
  acting,
}: Props) {
  const { t } = useLang();
  function handleSubmit() {
    onSubmit();
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Stop — ${label}`}>
      <div className="space-y-4">
        {variant === "cc" ? (
          <>
            {sizeText && <p className="-mt-2 text-sm text-muted">{sizeText}</p>}
            {/* cc-tally-01: the run's advisory tally (inv-02: blocks are counted by Deduct inventory). */}
            {runTally > 0 && (
              <p className="text-sm text-text">
                You tallied <strong className="font-mono tabular-nums">{runTally}</strong> this run
              </p>
            )}
            <p className="text-sm text-muted">{t("deduct.stop.note")}</p>
          </>
        ) : (
          <p className="text-sm text-muted">{t("hc.stop.note")}</p>
        )}

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            disabled={acting}
            onClick={handleSubmit}
            className="flex-1 min-h-[44px] bg-[var(--primary-bg)] text-[var(--primary-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {acting ? "Saving…" : "Stop"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
