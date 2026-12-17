"use client";
// Silo picker for the append row's silo cell (prod-b-03). Composes Modal + the shared SiloGrid;
// only tiles valid for this board (and, on Expansion, the row's lot) are clickable.
// rec-03: on Molding, a silo over 72 h or not aged enough asks first. It only warns — the operator
// can always continue, and no note is asked for. mold-02: the minimum is the one for the sheet's
// blocks (RC or V).
import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { ageNoteText, ageOfSilo, blockKind, underMinimumNotes } from "@/lib/productionSiloAging";
import type { SiloRow } from "@/lib/productionSilos";
import SiloGrid from "./SiloGrid";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  mode: "expansion" | "molding";
  silos: SiloRow[] | null;
  rowLotId: string | null;
  selectedNo: number | null;
  // Molding: the open sheet's block type.
  blockType?: string | null;
  onPick: (silo: SiloRow) => void;
}

const BTN =
  "min-h-[44px] px-4 py-2 rounded text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

export default function SiloPickerModal({ isOpen, onClose, mode, silos, rowLotId, selectedNo, blockType, onPick }: Props) {
  const { t } = useLang();
  const [asking, setAsking] = useState<{ silo: SiloRow; reasons: string[] } | null>(null);

  useEffect(() => {
    if (!isOpen) setAsking(null);
  }, [isOpen]);

  function pick(silo: SiloRow) {
    if (mode === "molding") {
      const nowMs = Date.now();
      const age = ageOfSilo(silo, nowMs);
      const reasons: string[] = [];
      if (age.level === "over") {
        reasons.push(t("production.silo.age.confirmOver").replace("{h}", (age.oldest_h ?? 0).toFixed(1)));
      }
      const [under, ...times] = underMinimumNotes(age, blockKind(blockType), nowMs).map((n) => ageNoteText(n, t));
      if (under) reasons.push(`${under} ${times.join(" · ")}`.trim());
      if (reasons.length) {
        setAsking({ silo, reasons });
        return;
      }
    }
    onPick(silo);
  }

  if (asking) {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={t("production.silo.age.confirmTitle").replace("{silo}", asking.silo.label)}
      >
        <ul className="space-y-2" role="alert">
          {asking.reasons.map((r) => (
            <li key={r} className="flex items-start gap-2 text-base text-text">
              <AlertTriangle size={20} className="shrink-0 mt-0.5 text-[var(--danger-bg)]" aria-hidden="true" />
              <span>{r}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2 justify-end pt-1">
          <button
            type="button"
            onClick={() => setAsking(null)}
            className={`${BTN} bg-[var(--ghost-bg)] text-text border border-border hover:bg-[var(--border-light)]`}
          >
            {t("production.silo.age.pickAnother")}
          </button>
          <button
            type="button"
            onClick={() => onPick(asking.silo)}
            className={`${BTN} bg-[var(--brand)] text-white hover:opacity-90`}
          >
            {t("production.silo.age.useAnyway")}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("production.silo.pickTitle")} size="xl">
      <p className="text-sm text-muted">
        {t(mode === "expansion" ? "production.silo.pickHintExpansion" : "production.silo.pickHintMolding")}
      </p>
      {silos ? (
        <SiloGrid silos={silos} mode={mode} rowLotId={rowLotId} selectedNo={selectedNo} onPick={pick} />
      ) : (
        <p className="text-sm text-muted">{t("production.silo.loading")}</p>
      )}
    </Modal>
  );
}
