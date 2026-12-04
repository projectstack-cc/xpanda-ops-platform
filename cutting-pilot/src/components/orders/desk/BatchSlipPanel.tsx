"use client";
// src/components/orders/desk/BatchSlipPanel.tsx — ord-dash-03
// "Batch packing slips" panel body (inside SlideOver size="xl" on /v2/orders). Drop zone →
// bulk bar → review table (BatchSlipRow). All state comes from useBatchSlips, owned by OrderDesk,
// so it survives Fix (the single-order form) and back. The close confirm is in-panel, not confirm().
import { useRef, useState } from "react";
import { FileUp, Loader2, X } from "lucide-react";
import type { BatchSlips } from "@/components/orders/desk/useBatchSlips";
import { isIncludable, issueContext, rowIssues, rowStatus, rowsToCreate, bulkLineState, MAX_BATCH_FILES, type BatchRow } from "@/lib/orders/batch";
import BatchSlipRow, { ROW_GRID } from "./BatchSlipRow";

const PRIMARY_BTN =
  "min-h-[44px] px-4 inline-flex items-center gap-2 rounded-md bg-[var(--brand)] text-white text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const GHOST_BTN =
  "min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

interface Props {
  batch: BatchSlips;
  onFix: (row: BatchRow<File>) => void;
  onOpenJob: (jobId: string) => void;
  /** Confirmed discard from the in-panel close prompt. */
  onDiscardAndClose: () => void;
}

export default function BatchSlipPanel({ batch, onFix, onOpenJob, onDiscardAndClose }: Props) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { rows } = batch;
  const ctx = issueContext(rows, batch.existing);
  const toCreate = rowsToCreate(rows, ctx).length;
  const busy = !!batch.creating;
  const anySelected = rows.some((r) => r.include);

  return (
    <div className="p-4 space-y-4">
      {batch.confirmingClose && (
        <div role="alertdialog" aria-labelledby="batch-close-q" className="rounded-lg border-2 border-[var(--warn-border)] bg-[var(--warn-bg)] p-3 space-y-2">
          <p id="batch-close-q" className="text-sm font-semibold text-[var(--warn-text)]">
            Close and discard {batch.pending} slip{batch.pending === 1 ? "" : "s"}?
          </p>
          <p className="text-xs text-[var(--warn-text)]">Created orders stay created. Slips not created yet are dropped from this batch.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={GHOST_BTN} onClick={() => batch.setConfirmingClose(false)} autoFocus>
              Keep working
            </button>
            <button type="button" className={PRIMARY_BTN} onClick={onDiscardAndClose}>
              Discard and close
            </button>
          </div>
        </div>
      )}

      {/* Drop zone */}
      <section>
        <label
          htmlFor="batch-slip-input"
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragEnter={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={(e) => { e.preventDefault(); setDrag(false); }}
          onDrop={(e) => { e.preventDefault(); setDrag(false); batch.addFiles(e.dataTransfer.files); }}
          className={`flex flex-col items-center justify-center gap-1.5 min-h-[88px] rounded-lg border-2 border-dashed ${drag ? "border-[var(--brand)]" : "border-[var(--input-border)]"} bg-[var(--surface-2)] text-center px-4 py-5 cursor-pointer hover:border-[var(--brand)] transition-colors motion-reduce:transition-none`}
        >
          <FileUp size={22} className="text-muted" aria-hidden="true" />
          <span className="text-sm font-medium text-text">Drop packing slips here, or click to pick them</span>
          <span className="text-xs text-muted">
            PDF only · up to {MAX_BATCH_FILES} slips · 10 MB each{rows.length ? ` · ${rows.length} in this batch` : ""}
          </span>
          <input
            ref={inputRef}
            id="batch-slip-input"
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files) batch.addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        <div aria-live="polite" className="min-h-[1.25rem] mt-2">
          {batch.progress && batch.progress.total > 0 && (
            <p className="text-xs text-muted inline-flex items-center gap-1.5">
              <Loader2 size={12} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Reading <span className="font-mono tabular-nums">{batch.progress.done}</span> of{" "}
              <span className="font-mono tabular-nums">{batch.progress.total}</span>…
            </p>
          )}
        </div>
        {batch.rejections.length > 0 && (
          <div role="alert" className="mt-2 rounded-md border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-xs px-3 py-2 flex items-start gap-2">
            <ul className="flex-1 space-y-0.5">
              {batch.rejections.map((r, i) => <li key={i} className="break-words">Not added — {r}</li>)}
            </ul>
            <button
              type="button"
              onClick={batch.dismissRejections}
              aria-label="Dismiss"
              className="shrink-0 min-h-[44px] min-w-[44px] -my-2 -mr-2 inline-flex items-center justify-center cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        {batch.precheckError && (
          <p role="status" className="mt-2 text-xs text-[var(--warn-text)]">{batch.precheckError}</p>
        )}
      </section>

      {/* Bulk bar */}
      {rows.length > 0 && (
        <div className="sticky top-0 z-10 -mx-4 px-4 py-2 bg-surface border-y border-border flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-muted">Set line for all selected:</span>
          {["Main Line", "Blue Line"].map((line) => {
            const state = bulkLineState(rows, line);
            return (
              <button
                key={line}
                type="button"
                aria-pressed={state === "all" ? true : state === "some" ? "mixed" : false}
                disabled={!anySelected || busy}
                onClick={() => batch.toggleLine(line)}
                className={`${GHOST_BTN} ${state === "all" ? "bg-[var(--ghost-bg)] border-[var(--brand)]" : ""}`}
              >
                {line}
                {state === "some" && <span className="text-[11px] text-muted font-normal">(some)</span>}
              </button>
            );
          })}
          <button type="button" className={GHOST_BTN} disabled={busy} onClick={batch.removeAll}>
            Remove all
          </button>
          <button type="button" className={`${PRIMARY_BTN} ml-auto`} disabled={busy || toCreate === 0} onClick={() => void batch.createAll()}>
            {busy ? (
              <>
                <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                Creating <span className="font-mono tabular-nums">{batch.creating!.done}</span> of{" "}
                <span className="font-mono tabular-nums">{batch.creating!.total}</span>…
              </>
            ) : (
              <>Create <span className="font-mono tabular-nums">{toCreate}</span> order{toCreate === 1 ? "" : "s"}</>
            )}
          </button>
        </div>
      )}

      <div aria-live="polite">
        {batch.summary && (
          <p role="status" className="rounded-md border border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-text)] text-sm font-semibold px-3 py-2">
            {batch.summary}
          </p>
        )}
      </div>

      {/* Review table */}
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--card-border)] px-4 py-8 text-sm text-muted">
          <p className="font-semibold text-text">No slips in this batch yet.</p>
          <p className="mt-1">
            Each slip you drop becomes a row: pick its line, check the issues, then create them together. A slip with a
            problem can be opened in the single-order form with Fix.
          </p>
        </div>
      ) : (
        <div>
          <div className={`hidden ${ROW_GRID} px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted`} aria-hidden="true">
            <span>Incl.</span>
            <span>Slip</span>
            <span>Line · carrier · pickup</span>
            <span>Issues</span>
          </div>
          <ul className="space-y-2">
            {rows.map((row) => {
              const issues = rowIssues(row, ctx);
              return (
                <BatchSlipRow
                  key={row.id}
                  row={row}
                  issues={issues}
                  status={rowStatus(row, issues)}
                  includable={isIncludable(row, issues)}
                  busy={busy}
                  onInclude={(v) => batch.setInclude(row.id, v)}
                  onInputs={(patch) => batch.setRowInputs(row.id, patch)}
                  onFix={() => onFix(row)}
                  onRemove={() => batch.remove(row.id)}
                  onOpenJob={onOpenJob}
                />
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
