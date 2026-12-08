"use client";
// src/components/orders/LineItemsEditor.tsx
// jbr-03 — the one order line-item editor, shared by OrderEditModal and the Job Board order panel
// (lifted out of OrderEditModal, behaviour unchanged). Controlled: the parent owns `lines` and saves
// them. Lines pass through whole — id, part_id and the zone fields are never touched here, so the
// orders PUT keeps existing ids (and cutting progress). New lines get a client-only React key kept in a
// parallel array, never on the line object, so nothing extra reaches a payload or a dirty snapshot.
import { useRef, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import PartsPicker from "./PartsPicker";
import type { OrderLineItem } from "./OrderEntryForm";

interface LineItemsEditorProps {
  lines: OrderLineItem[];
  onChange: (next: OrderLineItem[]) => void;
  /** 1-based positions of lines whose dimensions are missing (red border). */
  missingDimRows: Set<number>;
  /** Narrow layout for the order panel's 440px column. */
  compact?: boolean;
  disabled?: boolean;
}

export const EMPTY_LINE: OrderLineItem = { part_number: "", description: "", quantity: "", dimensions: "", density: "" };

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Math.random().toString(36).slice(2)}`;

const baseInput =
  "w-full rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] text-text text-sm px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:opacity-60";
const labelClass = "block text-xs font-semibold text-muted mb-1";
const ghostBtn =
  "min-h-[44px] px-4 inline-flex items-center gap-2 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-50 disabled:cursor-not-allowed";

export default function LineItemsEditor({ lines, onChange, missingDimRows, compact = false, disabled = false }: LineItemsEditorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Client keys, index-aligned with `lines`. Rebuilt only when the parent replaces the list with a
  // different length (load / reset); the editor's own add/remove keep it in step.
  const keysRef = useRef<string[]>([]);
  if (keysRef.current.length !== lines.length) keysRef.current = lines.map(() => newKey());
  const keys = keysRef.current;

  const inputClass = `${baseInput} ${compact ? "min-h-[48px] sm:min-h-[44px]" : "min-h-[44px]"}`;
  const dimsClass = (bad: boolean) => (bad ? inputClass.replace("border-[var(--input-border)]", "border-2 border-[var(--danger-ink)]") : inputClass);

  function update(idx: number, patch: Partial<OrderLineItem>) {
    onChange(lines.map((li, i) => (i === idx ? { ...li, ...patch } : li)));
  }
  function addLine() {
    keysRef.current = [...keys, newKey()];
    onChange([...lines, { ...EMPTY_LINE }]);
  }
  // Same rule as the modal's old addPartLine: a lone empty line is replaced by the picked part.
  function addPartLine(line: OrderLineItem) {
    const onlyEmpty = lines.length === 1 && !lines[0].part_number && !lines[0].description && !lines[0].dimensions;
    if (onlyEmpty) {
      keysRef.current = [newKey()];
      onChange([line]);
    } else {
      keysRef.current = [...keys, newKey()];
      onChange([...lines, line]);
    }
  }
  function removeLine(idx: number) {
    if (lines.length <= 1) return;
    keysRef.current = keys.filter((_, i) => i !== idx);
    onChange(lines.filter((_, i) => i !== idx));
    // The clicked button unmounts with its line: hand focus to the line that took its place.
    const nextIdx = Math.min(idx, lines.length - 2);
    requestAnimationFrame(() => rootRef.current?.querySelectorAll<HTMLButtonElement>("[data-line-remove]")[nextIdx]?.focus());
  }

  return (
    <div ref={rootRef} className="space-y-3">
      <div className="space-y-3">
        {lines.map((li, idx) => {
          const missing = missingDimRows.has(idx + 1);
          const n = idx + 1;
          const trash = (
            <button
              type="button"
              onClick={() => removeLine(idx)}
              disabled={disabled || lines.length <= 1}
              data-line-remove
              aria-label={compact ? `Remove line ${n}` : "Remove line"}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md border border-[var(--input-border)] text-muted hover:text-text hover:bg-[var(--ghost-bg)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          );
          const field = (label: string, el: ReactNode) => (
            <label className="block min-w-0">
              <span className={labelClass}>{label}</span>
              {el}
            </label>
          );
          const partInput = (
            <input type="text" value={li.part_number} disabled={disabled} onChange={(e) => update(idx, { part_number: e.target.value })} className={inputClass} />
          );
          const descInput = (
            <input type="text" value={li.description} disabled={disabled} onChange={(e) => update(idx, { description: e.target.value })} className={inputClass} />
          );
          const qtyInput = (
            <input
              type="number"
              min={0}
              inputMode={compact ? "numeric" : undefined}
              value={li.quantity}
              disabled={disabled}
              onChange={(e) => update(idx, { quantity: e.target.value })}
              className={inputClass}
            />
          );
          const dimsInput = (
            <input
              type="text"
              value={li.dimensions}
              disabled={disabled}
              onChange={(e) => update(idx, { dimensions: e.target.value })}
              placeholder="e.g. 76 x 38 x 12"
              aria-invalid={missing || undefined}
              data-line-dims={n}
              className={dimsClass(missing)}
            />
          );
          const densityInput = (
            <input
              type="text"
              value={li.density}
              disabled={disabled}
              onChange={(e) => update(idx, { density: e.target.value })}
              placeholder="1.0 RC"
              className={inputClass}
            />
          );
          return (
            <div key={li.id ?? keys[idx]} className={`rounded-lg border border-[var(--card-border)] ${compact ? "p-2.5" : "p-3"} space-y-2`}>
              {compact ? (
                <>
                  <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
                    {field("Part #", partInput)}
                    {field("Description", descInput)}
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1.3fr)_auto] gap-2 items-end">
                    {field("Qty", qtyInput)}
                    {field("Dimensions", dimsInput)}
                    {field("Density", densityInput)}
                    {trash}
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {field("Part number", partInput)}
                    {field("Description", descInput)}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
                    {field("Quantity", qtyInput)}
                    {field("Dimensions", dimsInput)}
                    {field("Density", densityInput)}
                    {trash}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={addLine} disabled={disabled} className={ghostBtn}>
          <Plus size={16} aria-hidden="true" />
          Add line
        </button>
        <button type="button" onClick={() => setPickerOpen(true)} disabled={disabled} className={ghostBtn}>
          From parts library
        </button>
      </div>
      <PartsPicker isOpen={pickerOpen} onClose={() => setPickerOpen(false)} onPick={addPartLine} />
    </div>
  );
}
