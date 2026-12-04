"use client";
// src/components/orders/desk/BatchSlipRow.tsx — ord-dash-03
// One slip in the batch review table. Phones: a stacked card, inputs full-width. md+: a table row
// (include | slip facts + actions | line / carrier / pickup | issues, wrapping). Created rows grey out
// and lock. Status is colour + text (STATUS_LABEL), never colour alone.
import { AlertCircle, AlertTriangle, Check, ExternalLink, FileWarning, Loader2, Trash2, Wrench } from "lucide-react";
import ProcessPicker from "@/components/board/ProcessPicker";
import CarrierSelect from "@/components/orders/CarrierSelect";
import { STATUS_LABEL, slipFacts, type RowIssues, type StatusKey } from "@/lib/orders/batch";
import type { SlipRow } from "@/components/orders/desk/useBatchSlips";

export const ROW_GRID = "md:grid md:grid-cols-[44px_minmax(0,1.15fr)_minmax(0,1.35fr)_minmax(0,1fr)] md:gap-3";

const CHIP: Record<StatusKey, string> = {
  reading: "bg-[var(--info-bg)] text-[var(--info-text)] border-[var(--info-border)]",
  ready: "bg-[var(--success-bg)] text-[var(--success-text)] border-transparent",
  created: "bg-[var(--success-bg)] text-[var(--success-text)] border-transparent",
  pick_line: "bg-[var(--ghost-bg)] text-text border-[var(--input-border)]",
  needs_fix: "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-border)]",
  duplicate: "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-border)]",
  address_review: "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-border)]",
  creating: "bg-[var(--info-bg)] text-[var(--info-text)] border-[var(--info-border)]",
  failed: "bg-[var(--danger-bg)] text-[var(--danger-text)] border-transparent",
};

const inputClass =
  "w-full min-h-[44px] rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] text-text text-sm px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:opacity-60";
const ghostBtn =
  "min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

interface Props {
  row: SlipRow;
  issues: RowIssues;
  status: StatusKey;
  includable: boolean;
  busy: boolean;
  onInclude: (v: boolean) => void;
  onInputs: (patch: Partial<Pick<SlipRow, "processes" | "carrier" | "customerPickup">>) => void;
  onFix: () => void;
  onRemove: () => void;
  onOpenJob: (jobId: string) => void;
}

export default function BatchSlipRow({ row, issues, status, includable, busy, onInclude, onInputs, onFix, onRemove, onOpenJob }: Props) {
  const facts = row.parse === "ok" ? slipFacts(row) : null;
  const created = row.outcome?.kind === "created" ? row.outcome.jobId : null;
  const dupJob =
    row.outcome?.kind === "duplicate" ? row.outcome.jobId : issues.blocking.find((i) => i.code === "duplicate_existing")?.jobId ?? null;
  const locked = !!created || status === "creating" || status === "reading" || busy;
  const serverError = row.outcome && (row.outcome.kind === "needs_fix" || row.outcome.kind === "failed" || row.outcome.kind === "duplicate") ? row.outcome.error : null;
  const label = facts?.invoice ? `invoice ${facts.invoice}` : row.filename;

  return (
    <li
      className={`rounded-lg border border-[var(--card-border)] bg-surface p-3 space-y-3 md:space-y-0 ${ROW_GRID} ${created ? "opacity-60" : ""}`}
      aria-label={`Slip ${label}: ${STATUS_LABEL[status]}`}
    >
      {/* Include */}
      <div className="flex items-start">
        <label className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] cursor-pointer has-[:disabled]:cursor-not-allowed">
          <input
            type="checkbox"
            checked={row.include}
            disabled={!includable || locked}
            onChange={(e) => onInclude(e.target.checked)}
            aria-label={`Include ${label}`}
            className="h-5 w-5 accent-[var(--brand)]"
          />
        </label>
        <span className="md:hidden ml-1 mt-3 text-xs text-muted">Include</span>
      </div>

      {/* Status + slip facts + actions */}
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {created ? (
            <button
              type="button"
              onClick={() => onOpenJob(created)}
              className={`min-h-[44px] inline-flex items-center gap-1 px-2 rounded border text-xs font-semibold cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${CHIP.created}`}
            >
              <Check size={13} aria-hidden="true" /> Created <ExternalLink size={12} aria-hidden="true" />
            </button>
          ) : (
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-semibold ${CHIP[status]}`}>
              {(status === "reading" || status === "creating") && <Loader2 size={12} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
              {STATUS_LABEL[status]}
            </span>
          )}
          {facts?.invoice ? (
            <span className="font-mono tabular-nums text-sm font-semibold text-text">#{facts.invoice}</span>
          ) : row.parse === "ok" ? (
            <span className="text-xs text-muted">No invoice #</span>
          ) : null}
        </div>
        {facts ? (
          <>
            <p className="text-sm font-medium text-text break-words">{facts.customer || <span className="text-muted">No customer</span>}</p>
            <p className="text-xs text-muted font-mono tabular-nums">
              {facts.shipDay} · {facts.lineCount} line{facts.lineCount === 1 ? "" : "s"} · {facts.totalBdft.toLocaleString("en-US")} bdft
            </p>
            {facts.zones && <p className="text-xs text-text break-words">{facts.zones}</p>}
          </>
        ) : row.parse === "failed" ? (
          <p className="text-sm text-muted inline-flex items-center gap-1.5"><FileWarning size={14} aria-hidden="true" /> Not read</p>
        ) : (
          <p className="text-sm text-muted">Waiting to read…</p>
        )}
        <p className="text-[11px] text-muted break-all">{row.filename}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          {!created && (
            <button type="button" onClick={onFix} disabled={locked} className={ghostBtn}>
              <Wrench size={14} aria-hidden="true" /> Fix
            </button>
          )}
          {dupJob && !created && (
            <button type="button" onClick={() => onOpenJob(dupJob)} className={ghostBtn}>
              <ExternalLink size={14} aria-hidden="true" /> Existing order
            </button>
          )}
          <button type="button" onClick={onRemove} disabled={status === "creating" || busy} className={ghostBtn} aria-label={`Remove ${label}`}>
            <Trash2 size={14} aria-hidden="true" /> Remove
          </button>
        </div>
      </div>

      {/* Row inputs */}
      <div className="min-w-0 space-y-3">
        <fieldset disabled={locked || row.parse !== "ok"} className="space-y-2 min-w-0">
          <legend className="text-xs font-semibold text-muted mb-1">Line *</legend>
          <ProcessPicker
            hint="Main Line or Blue Line required."
            value={row.processes}
            onChange={(names) => onInputs({ processes: names })}
            disabled={locked || row.parse !== "ok"}
          />
        </fieldset>
        <label className="block">
          <span className="block text-xs font-semibold text-muted mb-1">Carrier</span>
          <CarrierSelect value={row.carrier} onChange={(v) => onInputs({ carrier: v })} disabled={locked || row.parse !== "ok"} className={inputClass} />
        </label>
        <label className="inline-flex items-center gap-2 min-h-[44px] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={row.customerPickup}
            disabled={locked || row.parse !== "ok"}
            onChange={(e) => onInputs({ customerPickup: e.target.checked })}
            className="h-5 w-5 accent-[var(--brand)]"
          />
          <span className="text-sm font-medium text-text">Customer pickup</span>
        </label>
      </div>

      {/* Issues */}
      <div className="min-w-0">
        <IssueList row={row} issues={issues} serverError={serverError} />
      </div>
    </li>
  );
}

function IssueList({ row, issues, serverError }: { row: SlipRow; issues: RowIssues; serverError: string | null }) {
  const review = row.outcome?.kind === "address_review" ? row.outcome : null;
  const hasAny = issues.blocking.length || issues.warnings.length || serverError || review;
  if (!hasAny) {
    if (row.parse !== "ok" || row.outcome?.kind === "created") return null;
    return <p className="text-xs text-muted">No issues.</p>;
  }
  return (
    <ul className="space-y-1.5 text-xs" aria-label="Issues">
      {serverError && (
        <li className="flex gap-1.5 text-[var(--danger-ink)] font-semibold break-words">
          <AlertCircle size={14} className="shrink-0 mt-px" aria-hidden="true" /> {serverError}
        </li>
      )}
      {review && (
        <li className="flex gap-1.5 text-[var(--warn-text)] font-semibold break-words">
          <AlertTriangle size={14} className="shrink-0 mt-px" aria-hidden="true" />
          <span>
            Address correction needs review: {[review.standardized.street, review.standardized.street2].filter(Boolean).join(" ")},{" "}
            {[review.standardized.city, review.standardized.state, review.standardized.zip].filter(Boolean).join(" ")}. Use Fix to choose.
          </span>
        </li>
      )}
      {issues.blocking.map((i) =>
        i.code === "pick_line" ? (
          <li key={i.code} className="flex gap-1.5 text-text font-semibold">
            <AlertCircle size={14} className="shrink-0 mt-px text-muted" aria-hidden="true" /> {i.text}
          </li>
        ) : (
          <li key={i.code} className="flex gap-1.5 text-[var(--danger-ink)] font-semibold break-words">
            <AlertCircle size={14} className="shrink-0 mt-px" aria-hidden="true" /> {i.text}
          </li>
        ),
      )}
      {issues.warnings.map((w, idx) => (
        <li key={`${w.code}-${idx}`} className="flex gap-1.5 text-[var(--warn-text)] break-words">
          <AlertTriangle size={14} className="shrink-0 mt-px" aria-hidden="true" /> {w.text}
        </li>
      ))}
    </ul>
  );
}
