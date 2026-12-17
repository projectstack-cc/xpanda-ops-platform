"use client";
// mold-02: shown only when the sheet's last row is more than 2 hours old — the finish time is the
// moment of closing, not the last row. Information only; closing is never refused.
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { BTN_GHOST, BTN_PRIMARY } from "./ui";

interface Props {
  isOpen: boolean;
  variant: "molding" | "expansion";
  lastRowTime: string;
  acting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function CloseSheetModal({ isOpen, variant, lastRowTime, acting, onConfirm, onCancel }: Props) {
  const { t } = useLang();
  return (
    <Modal isOpen={isOpen} onClose={onCancel} title={t("production.session.closeConfirmTitle")}>
      <p className="text-base text-text">
        {t(variant === "molding" ? "production.session.closeLastBlock" : "production.session.closeLastBatch").replace(
          "{when}",
          lastRowTime
        )}
      </p>
      <div className="flex flex-wrap gap-2 justify-end pt-1">
        <button type="button" onClick={onCancel} className={BTN_GHOST}>
          {t("production.common.cancel")}
        </button>
        <button type="button" disabled={acting} onClick={onConfirm} className={BTN_PRIMARY}>
          {t("production.session.closeSheet")}
        </button>
      </div>
    </Modal>
  );
}
