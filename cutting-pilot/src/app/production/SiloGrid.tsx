"use client";
// The ONE silo tile grid (prod-b-03), used by SiloPickerModal (mode expansion | molding) and
// SilosView (mode view). Tile = label, translated state, lot, bead type, kg added since the fill
// started, and time since full (full / in_use). In pick modes, tiles the row can't use are
// disabled with a one-line reason. Colors are status tokens only; state is always text + color.
// rec-03: filled date / time, the 60 h / 72 h flag and the RC / V ready times (text + icon).
import { useEffect, useState } from "react";
import { AlertTriangle, Check, Clock } from "lucide-react";
import { useLang } from "@/components/lang";
import { formatEtDateTime, parseStoredUtc } from "@/lib/etDateTime";
import { ageNoteText, ageOfSilo, limitNote, readyNotes, type SiloAgeNote } from "@/lib/productionSiloAging";
import { formatDuration } from "@/lib/time";
import type { SiloRow, SiloState } from "@/lib/productionSilos";
import { SILO_STATE_CLS, SILO_STATE_KEY } from "./siloStateStyle";

export type SiloGridMode = "expansion" | "molding" | "view";

interface Props {
  silos: SiloRow[];
  mode: SiloGridMode;
  // Expansion: the append row's selected lot id — a `filling` silo is pickable only for that lot.
  rowLotId?: string | null;
  // Pick modes: called for enabled tiles. View mode: called for every tile when provided
  // (manager correction); omitted = tiles are read-only.
  onPick?: (silo: SiloRow) => void;
  selectedNo?: number | null;
}

const NOTE_CLS: Record<SiloAgeNote["tone"], string> = {
  over: "self-start px-1.5 py-0.5 rounded font-semibold bg-[var(--danger-bg)] text-[var(--danger-text)]",
  warn: "self-start px-1.5 py-0.5 rounded border font-semibold bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-border)]",
  wait: "text-muted",
  ready: "text-text font-semibold",
};
const NOTE_ICON = { over: AlertTriangle, warn: Clock, wait: Clock, ready: Check };

// null = pickable; otherwise the i18n key (+ lot) explaining why not.
function disabledReason(s: SiloRow, mode: SiloGridMode, rowLotId: string | null | undefined): string | null {
  if (mode === "view") return null;
  if (!s.active) return "production.silo.reason.inactive";
  if (mode === "expansion") {
    if (s.state === "empty") return null;
    if (s.state === "filling" && rowLotId && s.lot_id === rowLotId) return null;
    return "production.silo.reason.holdsLot";
  }
  if (s.state === "full" || s.state === "in_use") return null;
  return s.state === "empty" ? "production.silo.reason.empty" : "production.silo.reason.stillFilling";
}

export default function SiloGrid({ silos, mode, rowLotId, onPick, selectedNo }: Props) {
  const { t } = useLang();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2">
      {silos.map((s) => {
        const reasonKey = disabledReason(s, mode, rowLotId);
        const clickable = !!onPick && reasonKey === null;
        const fullMs = s.state === "full" || s.state === "in_use" ? parseStoredUtc(s.full_at) : null;
        const age = ageOfSilo(s, nowMs);
        const limit = limitNote(age);
        const notes = [...(limit ? [limit] : []), ...readyNotes(age, nowMs)];
        const over = age.level === "over";
        const selected = selectedNo === s.silo_no;
        return (
          <button
            key={s.silo_no}
            type="button"
            disabled={!clickable}
            onClick={clickable ? () => onPick!(s) : undefined}
            aria-label={`${s.label} — ${t(SILO_STATE_KEY[s.state])}${s.lot_no ? ` — ${t("production.field.lotNo")} ${s.lot_no}` : ""}${notes.map((n) => ` — ${ageNoteText(n, t)}`).join("")}`}
            className={[
              "min-h-[44px] text-left rounded px-3 py-2 flex flex-col gap-1",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
              over ? "border-2 border-[var(--danger-bg)]" : "border border-border",
              clickable ? `cursor-pointer ${over ? "" : "hover:border-text"}` : "cursor-default",
              !s.active ? "opacity-60 bg-[var(--ghost-bg)]" : "bg-surface",
              reasonKey !== null ? "opacity-60" : "",
              selected ? "ring-2 ring-[var(--accent)]" : "",
            ].join(" ")}
          >
            <span className="flex items-center justify-between gap-2">
              <span className={["text-sm font-semibold text-text", !s.active ? "line-through" : ""].join(" ")}>
                {s.label}
              </span>
              <span className={`px-2 py-0.5 rounded border text-xs font-semibold whitespace-nowrap ${SILO_STATE_CLS[s.state]}`}>
                {t(SILO_STATE_KEY[s.state])}
              </span>
            </span>
            {s.state !== "empty" ? (
              <>
                <span className="text-xs text-muted">
                  {t("production.field.lotNo")}{" "}
                  <span className="font-mono tabular-nums text-text font-semibold">{s.lot_no ?? "—"}</span>
                  {s.bead_type ? <span> · {s.bead_type}</span> : null}
                </span>
                <span className="text-xs text-muted">
                  <span className="font-mono tabular-nums text-text">{Number(s.kg_added || 0).toFixed(1)}</span> kg
                  {fullMs !== null && (
                    <>
                      {" · "}
                      {t("production.silo.fullFor")}{" "}
                      <span className="font-mono tabular-nums text-text">
                        {formatDuration((nowMs - fullMs) / 1000)}
                      </span>
                    </>
                  )}
                </span>
                {fullMs !== null && (
                  <span className="text-xs text-muted">
                    {t("production.silo.filled")}{" "}
                    <span className="font-mono tabular-nums text-text">{formatEtDateTime(s.full_at)}</span>
                  </span>
                )}
                {notes.map((n) => {
                  const Icon = NOTE_ICON[n.tone];
                  return (
                    <span key={n.key} className={`inline-flex items-center gap-1 text-xs ${NOTE_CLS[n.tone]}`}>
                      <Icon size={14} className="shrink-0" aria-hidden="true" />
                      {ageNoteText(n, t)}
                    </span>
                  );
                })}
              </>
            ) : (
              <span className="text-xs text-[var(--text-hint)]">{t("production.silo.noLot")}</span>
            )}
            {reasonKey && (
              <span className="text-xs text-muted">
                {t(reasonKey).replace("{lot}", s.lot_no ?? "—")}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
