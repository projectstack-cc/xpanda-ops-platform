"use client";
// mold-01: the Transition block controls — toggle, "Changing from", usable decision, note. One
// definition, used above the append row (ProductionBoard) and in the row edit modal (EditRowModal).
// Also exports the usable picker for the Decide pop-up, and the draft → request body mapping.
import { useLang } from "@/components/lang";
import { TRANSITION_NOTE_MAX, type TransitionUsable } from "@/lib/productionTransition";
import { FIELD_CLASS, LABEL_CLASS } from "./ui";

export type UsableChoice = "" | "1" | "0"; // "" = decide later

export interface TransitionDraft {
  on: boolean;
  from: string;
  usable: UsableChoice;
  note: string;
}
export const EMPTY_TRANSITION: TransitionDraft = { on: false, from: "", usable: "", note: "" };

export interface TransitionRow {
  transition?: number | null;
  transition_from?: string | null;
  transition_usable?: number | null;
  transition_note?: string | null;
}

export const rowToTransition = (row: TransitionRow): TransitionDraft => ({
  on: row.transition === 1,
  from: row.transition_from ?? "",
  usable: row.transition_usable === 1 ? "1" : row.transition_usable === 0 ? "0" : "",
  note: row.transition_note ?? "",
});
export const usableValue = (v: UsableChoice): TransitionUsable => (v === "1" ? 1 : v === "0" ? 0 : null);

// Request body for a new row ({} when off) or only what changed on an existing one.
export function transitionBody(d: TransitionDraft, before: TransitionDraft = EMPTY_TRANSITION): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (d.on !== before.on) body.transition = d.on;
  if (!d.on) return body;
  if (d.from !== before.from || !before.on) body.transition_from = d.from;
  if (d.usable !== before.usable) body.transition_usable = usableValue(d.usable);
  if (d.note !== before.note) body.transition_note = d.note;
  return body;
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

export function UsablePicker({
  value,
  onChange,
  allowLater = true,
}: {
  value: UsableChoice;
  onChange: (v: UsableChoice) => void;
  allowLater?: boolean;
}) {
  const { t } = useLang();
  const choices: [UsableChoice, string][] = [
    ["1", "production.transition.usable"],
    ["0", "production.transition.notUsable"],
  ];
  if (allowLater) choices.push(["", "production.transition.later"]);
  return (
    <div role="group" aria-label={t("production.transition.usableLabel")} className="flex flex-wrap gap-1">
      {choices.map(([v, key]) => (
        <button
          key={v || "later"}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={[
            "min-h-[44px] px-4 rounded border text-sm font-semibold cursor-pointer",
            FOCUS,
            value === v
              ? "bg-[var(--brand)] border-[var(--brand)] text-white"
              : "bg-[var(--ghost-bg)] border-border text-muted hover:text-text",
          ].join(" ")}
        >
          {t(key)}
        </button>
      ))}
    </div>
  );
}

export function TransitionNote({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useLang();
  return (
    <label className="block">
      <span className={LABEL_CLASS}>
        {t("production.transition.note")} <span className="font-normal">({t("production.transition.optional")})</span>
      </span>
      <input
        type="text"
        maxLength={TRANSITION_NOTE_MAX}
        className={FIELD_CLASS}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

interface Props {
  value: TransitionDraft;
  onChange: (v: TransitionDraft) => void;
  blockTypes: string[];
  sheetType: string | null;
  previousType: string | null;
  // "Changed from 1.0 RC" beside the toggle (append row only).
  showHint?: boolean;
}

export default function TransitionFields({ value, onChange, blockTypes, sheetType, previousType, showHint }: Props) {
  const { t } = useLang();
  const choices = blockTypes.filter((v) => v !== sheetType);
  // A saved "from" that has since been deactivated stays selectable, so an edit doesn't drop it.
  if (value.from && !choices.includes(value.from)) choices.push(value.from);
  const changed = previousType !== null && previousType !== sheetType;

  function toggle() {
    if (value.on) onChange({ ...value, on: false });
    else onChange({ ...value, on: true, from: value.from || (changed && choices.includes(previousType) ? previousType : "") });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          role="switch"
          aria-checked={value.on}
          onClick={toggle}
          className={`inline-flex items-center gap-3 min-h-[44px] pr-2 rounded text-sm font-semibold text-text cursor-pointer ${FOCUS}`}
        >
          <span
            aria-hidden="true"
            className={[
              "inline-flex items-center w-12 h-7 p-1 rounded-full border",
              value.on
                ? "justify-end bg-[var(--brand)] border-[var(--brand)]"
                : "justify-start bg-[var(--ghost-bg)] border-[var(--muted)]",
            ].join(" ")}
          >
            <span className={["w-5 h-5 rounded-full", value.on ? "bg-white" : "bg-[var(--muted)]"].join(" ")} />
          </span>
          {t("production.transition.toggle")}
        </button>
        {showHint && changed && (
          <span className="text-sm text-muted">
            {t("production.transition.changedFrom")} <span className="font-semibold text-text">{previousType}</span>
          </span>
        )}
      </div>
      {value.on && (
        <div className="flex flex-col md:flex-row md:flex-wrap gap-3 md:items-end">
          <label className="block md:w-48">
            <span className={LABEL_CLASS}>{t("production.transition.changingFrom")}</span>
            <select
              className={FIELD_CLASS + " cursor-pointer"}
              value={value.from}
              onChange={(e) => onChange({ ...value, from: e.target.value })}
            >
              <option value="">{t("production.newSheet.selectPlaceholder")}</option>
              {choices.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <UsablePicker value={value.usable} onChange={(usable) => onChange({ ...value, usable })} />
          <div className="md:flex-1 md:min-w-[12rem]">
            <TransitionNote value={value.note} onChange={(note) => onChange({ ...value, note })} />
          </div>
        </div>
      )}
    </div>
  );
}
