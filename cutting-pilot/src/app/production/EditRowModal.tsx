"use client";
// Edit form for one Molding block / Expansion batch row. One component, variant prop — same
// field definitions (fields.ts) the append row uses, composing the shared Modal primitive.
// Only `editable` fields render (operator is display-only, never editable here).
// prod-b-03: `manageOnly` fields (silo / lot) render only for managers — silo as a 1–12 select,
// lot as a select of received lots. They never change silo state.
// mold-01: `transition` (molding only) adds the Transition block controls under the fields.
import { useEffect, useState } from "react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { type RowFieldDef } from "./fields";
import TransitionFields, { EMPTY_TRANSITION, type TransitionDraft } from "./TransitionFields";

const SILO_NOS = Array.from({ length: 12 }, (_, i) => String(i + 1));

interface Props {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  size?: "md" | "lg" | "xl";
  fields: RowFieldDef[];
  optionValues: Record<string, string[]>;
  initialValues: Record<string, string>;
  onSubmit: (values: Record<string, string>, transition: TransitionDraft) => void;
  acting: boolean;
  canManage: boolean;
  // Lot numbers a manager may pick for lot_no (already filtered by the caller).
  lots: string[];
  transition?: { initial: TransitionDraft; blockTypes: string[]; sheetType: string | null; previousType: string | null };
}

const FIELD_CLASS =
  "w-full min-h-[44px] px-3 rounded border border-border bg-bg text-text text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const LABEL_CLASS = "block text-xs font-semibold text-muted mb-1";

export default function EditRowModal({
  isOpen,
  onClose,
  title,
  size = "md",
  fields,
  optionValues,
  initialValues,
  onSubmit,
  acting,
  canManage,
  lots,
  transition,
}: Props) {
  const { t } = useLang();
  const [values, setValues] = useState<Record<string, string>>(initialValues);
  const [draft, setDraft] = useState<TransitionDraft>(EMPTY_TRANSITION);
  const editableFields = fields.filter((f) => f.editable && (!f.manageOnly || canManage));
  const hasManageOnly = editableFields.some((f) => f.manageOnly);

  useEffect(() => {
    if (isOpen) {
      setValues(initialValues);
      setDraft(transition?.initial ?? EMPTY_TRANSITION);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  function set(key: string, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSubmit(values, draft);
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size={size}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {editableFields.map((f) => (
            <label key={f.key} className="block">
              <span className={LABEL_CLASS}>
                {t(f.labelKey)}
                {draft.on && f.key === "block_weight_lbs" && (
                  <span className="font-normal"> ({t("production.transition.optional")})</span>
                )}
              </span>
              {f.key === "silo" || f.key === "lot_no" ? (
                <select
                  className={FIELD_CLASS + " cursor-pointer"}
                  value={values[f.key] ?? ""}
                  onChange={(e) => set(f.key, e.target.value)}
                >
                  <option value="">{t("production.newSheet.selectPlaceholder")}</option>
                  {(f.key === "silo" ? SILO_NOS : lots).map((v) => (
                    <option key={v} value={v}>
                      {f.key === "silo" ? `${t("production.field.silo")} ${v}` : v}
                    </option>
                  ))}
                  {f.key === "lot_no" && initialValues.lot_no && !lots.includes(initialValues.lot_no) && (
                    <option value={initialValues.lot_no}>{initialValues.lot_no}</option>
                  )}
                </select>
              ) : f.input === "select" ? (
                <select
                  className={FIELD_CLASS + " cursor-pointer"}
                  value={values[f.key] ?? ""}
                  onChange={(e) => set(f.key, e.target.value)}
                >
                  {/* chk-03: a block size can be changed, never cleared. An older block saved without one
                      shows the placeholder, which can't be picked again. */}
                  {f.key === "block_size" ? (
                    !initialValues.block_size && (
                      <option value="" disabled hidden>
                        {t("production.newSheet.selectPlaceholder")}
                      </option>
                    )
                  ) : (
                    <option value="">{t("production.newSheet.selectPlaceholder")}</option>
                  )}
                  {(optionValues[f.optionsKey ?? ""] ?? []).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={f.input}
                  step={f.input === "number" ? "any" : undefined}
                  placeholder={f.placeholder}
                  className={FIELD_CLASS}
                  value={values[f.key] ?? ""}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              )}
            </label>
          ))}
        </div>
        {transition && (
          <TransitionFields
            value={draft}
            onChange={setDraft}
            blockTypes={transition.blockTypes}
            sheetType={transition.sheetType}
            previousType={transition.previousType}
          />
        )}
        {hasManageOnly && <p className="text-xs text-muted">{t("production.silo.editNote")}</p>}

        <div className="flex gap-2 justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {t("production.common.cancel")}
          </button>
          <button
            type="submit"
            disabled={acting}
            className="min-h-[44px] px-4 py-2 bg-[var(--brand)] text-white rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {acting ? t("production.edit.saving") : t("production.edit.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
