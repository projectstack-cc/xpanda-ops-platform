"use client";
// br-02 — "Request blocks" modal on the Main/Blue Line board. Sends a block request to the
// Cross Cutter (POST /v2/api/cutting/block-requests). English only, like the rest of the board.
import { useEffect, useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import Modal from "@/components/Modal";
import {
  BR_LINES,
  BR_NEEDED_BY,
  BR_NEEDED_BY_LABELS,
  BR_TYPES,
  BR_TYPE_LABELS,
  type BrLine,
  type BrNeededBy,
  type BrType,
} from "@/lib/cutting/blockRequests";
import type { CuttingJob } from "./types";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Line from the operator's open session (prefill), or null. */
  sessionLine: BrLine | null;
  jobs: CuttingJob[];
  onSent: (line: BrLine) => void;
}

const toggleBase =
  "touch-manipulation flex-1 min-h-[52px] px-3 rounded-lg border-2 text-base font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const toggleOn = "border-[var(--info-text)] bg-[var(--info-bg)] text-[var(--info-text)]";
const toggleOff = "border-border bg-[var(--ghost-bg)] text-text hover:bg-[var(--border-light)]";
const inputCls =
  "w-full min-h-[44px] px-3 py-2 bg-[var(--input-bg)] border border-[var(--input-border)] rounded text-base text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const labelCls = "block text-sm font-semibold text-text mb-1.5";

export default function BlockRequestModal({ isOpen, onClose, sessionLine, jobs, onSent }: Props) {
  const [line, setLine] = useState<BrLine | null>(null);
  const [type, setType] = useState<BrType | null>(null);
  const [qty, setQty] = useState("1");
  const [size, setSize] = useState("");
  const [jobId, setJobId] = useState("");
  const [neededBy, setNeededBy] = useState<BrNeededBy>("asap");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh form on every open; line prefilled from the open session.
  useEffect(() => {
    if (!isOpen) return;
    setLine(sessionLine);
    setType(null);
    setQty("1");
    setSize("");
    setJobId("");
    setNeededBy("asap");
    setNote("");
    setBusy(false);
    setError(null);
  }, [isOpen, sessionLine]);

  const jobOptions = useMemo(
    () => (line ? jobs.filter((j) => j.requiredLines.includes(line)) : []),
    [jobs, line]
  );

  const qtyNum = Number(qty);
  const qtyValid = /^\d+$/.test(qty) && qtyNum >= 1 && qtyNum <= 999;
  const canSend = !!line && !!type && qtyValid && !busy;

  function pickLine(l: BrLine) {
    if (l !== line) setJobId(""); // INV list depends on the line
    setLine(l);
  }

  function stepQty(delta: number) {
    const n = qtyValid ? qtyNum : 1;
    setQty(String(Math.min(999, Math.max(1, n + delta))));
  }

  async function send() {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/v2/api/cutting/block-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          line,
          request_type: type,
          qty: qtyNum,
          size_text: size.trim() || undefined,
          job_id: jobId || undefined,
          needed_by: neededBy,
          note: note.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && line) {
        onSent(line);
        return;
      }
      setError(data?.error || `Request failed (${res.status}).`);
    } catch {
      setError("Network error — check connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Request blocks from Cross Cutter" size="lg">
      <div className="space-y-4">
        <div>
          <span className={labelCls}>Line</span>
          <div className="flex gap-2" role="group" aria-label="Line">
            {BR_LINES.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={line === l}
                onClick={() => pickLine(l)}
                className={`${toggleBase} ${line === l ? toggleOn : toggleOff}`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className={labelCls}>Type</span>
          <div className="flex gap-2" role="group" aria-label="Type">
            {BR_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                onClick={() => setType(t)}
                className={`${toggleBase} ${type === t ? toggleOn : toggleOff}`}
              >
                {BR_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="br-qty" className={labelCls}>Qty</label>
            <div className="flex items-stretch gap-2">
              <button
                type="button"
                aria-label="Less"
                onClick={() => stepQty(-1)}
                className="touch-manipulation min-w-[52px] min-h-[52px] flex items-center justify-center rounded-lg border border-border bg-[var(--ghost-bg)] text-text cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Minus size={20} aria-hidden="true" />
              </button>
              <input
                id="br-qty"
                type="number"
                inputMode="numeric"
                min={1}
                max={999}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className={`${inputCls} text-center text-xl font-bold tabular-nums min-w-0`}
              />
              <button
                type="button"
                aria-label="More"
                onClick={() => stepQty(1)}
                className="touch-manipulation min-w-[52px] min-h-[52px] flex items-center justify-center rounded-lg border border-border bg-[var(--ghost-bg)] text-text cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Plus size={20} aria-hidden="true" />
              </button>
            </div>
            {!qtyValid && <p className="text-sm text-[var(--danger-ink)] mt-1">Enter a whole number from 1 to 999.</p>}
          </div>
          <div>
            <label htmlFor="br-size" className={labelCls}>Size <span className="font-normal text-muted">(optional)</span></label>
            <input
              id="br-size"
              type="text"
              maxLength={60}
              placeholder="e.g. 174/24 (82/82)"
              value={size}
              onChange={(e) => setSize(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="br-inv" className={labelCls}>INV # <span className="font-normal text-muted">(optional)</span></label>
            <select
              id="br-inv"
              value={jobId}
              onChange={(e) => setJobId(e.target.value)}
              disabled={!line}
              className={`${inputCls} disabled:opacity-60`}
            >
              <option value="">{line ? "None" : "Pick a line first"}</option>
              {jobOptions.map((j) => (
                <option key={j.id} value={j.id}>
                  INV {j.invoice_number} · {j.customer}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={labelCls}>Needed by</span>
            <div className="flex gap-2" role="group" aria-label="Needed by">
              {BR_NEEDED_BY.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={neededBy === n}
                  onClick={() => setNeededBy(n)}
                  className={`${toggleBase} min-h-[44px] ${neededBy === n ? toggleOn : toggleOff}`}
                >
                  {BR_NEEDED_BY_LABELS[n]}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="br-note" className={labelCls}>Note <span className="font-normal text-muted">(optional)</span></label>
          <textarea
            id="br-note"
            maxLength={200}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={`${inputCls} resize-none`}
          />
          <p className="text-xs text-muted text-right tabular-nums">{note.length}/200</p>
        </div>

        {error && (
          <p role="alert" className="rounded border border-[var(--danger-soft-border)] bg-[var(--danger-soft-bg)] text-[var(--danger-ink)] px-3 py-2 text-sm font-medium">
            {error}
          </p>
        )}

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={send}
            disabled={!canSend}
            className="touch-manipulation flex-1 min-h-[52px] bg-[var(--primary-bg)] text-[var(--primary-text)] rounded-lg text-base font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {busy ? "Sending…" : "Send request"}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="touch-manipulation min-h-[52px] px-5 bg-[var(--ghost-bg)] text-text border border-border rounded-lg text-base font-semibold cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
