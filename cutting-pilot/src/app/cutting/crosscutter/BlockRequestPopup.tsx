"use client";
// br-02 — flashing block-request popup on the Cross Cutter board. Polls
// GET /v2/api/cutting/block-requests?scope=pending every 15 s (paused while the page is hidden).
// Shows whenever ≥1 request is pending, oldest first, with a pager when several wait.
// No sound. No X / backdrop / Escape: it closes only when every request is answered through
// its own Accept / Can't do buttons. A failed fetch keeps the last list and never blocks the board.
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Modal from "@/components/Modal";
import { BR_NEEDED_BY_LABELS, BR_TYPE_LABELS, type BrNeededBy, type BrType } from "@/lib/cutting/blockRequests";
import { secondsSince } from "@/lib/time";

const POLL_MS = 15000;

interface PendingRequest {
  id: string;
  line: string;
  request_type: string;
  qty: number;
  size_text: string | null;
  invoice_number: string | null;
  needed_by: string;
  note: string | null;
  requested_by_name: string;
  requested_at: string;
}

interface Props {
  /** Refresh the CC queue (ChunkBoard's fetchAll(true)) after an accept. */
  onAccepted: () => void;
  showToast: (msg: string, ok?: boolean) => void;
}

function relTime(ts: string, nowMs: number): string {
  const s = secondsSince(ts, nowMs);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ${m % 60} min ago`;
}

export default function BlockRequestPopup({ onAccepted, showToast }: Props) {
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [index, setIndex] = useState(0);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const fetchPending = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/cutting/block-requests?scope=pending");
      const data = await res.json();
      if (data?.ok) setPending(data.requests ?? []);
      // !ok: keep the last list; the next tick retries.
    } catch {
      // network: keep the last list; the next tick retries.
    } finally {
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    fetchPending();
    const t = setInterval(() => {
      if (!document.hidden) fetchPending();
    }, POLL_MS);
    const onVis = () => {
      if (!document.hidden) fetchPending();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchPending]);

  const current = pending[Math.min(index, pending.length - 1)] ?? null;
  const currentId = current?.id ?? null;

  // Keep the pager in range, and reset the Can't-do field whenever the shown request changes.
  useEffect(() => {
    if (index > 0 && index >= pending.length) setIndex(Math.max(0, pending.length - 1));
  }, [pending.length, index]);
  useEffect(() => {
    setDeclining(false);
    setReason("");
  }, [currentId]);

  function dropCurrent(id: string) {
    setPending((list) => list.filter((r) => r.id !== id));
  }

  async function answer(kind: "accept" | "decline") {
    if (!current || busy) return;
    const id = current.id;
    setBusy(true);
    try {
      const res = await fetch(`/v2/api/cutting/block-requests/${encodeURIComponent(id)}/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: kind === "decline" ? JSON.stringify({ reason: reason.trim() }) : undefined,
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        dropCurrent(id);
        if (kind === "accept") {
          showToast("Added to the queue — next up");
          onAccepted();
        } else {
          showToast("Sent “Can't do” to the line.");
        }
        fetchPending();
      } else if (res.status === 409) {
        showToast("Already handled on another tablet", false);
        dropCurrent(id);
        fetchPending();
      } else {
        showToast(data?.error || `Failed (${res.status}).`, false);
      }
    } catch {
      showToast("Network error — try again.", false);
    } finally {
      setBusy(false);
    }
  }

  if (!current) return null;

  const pos = Math.min(index, pending.length - 1);
  const typeLabel = BR_TYPE_LABELS[current.request_type as BrType] ?? current.request_type;
  const reasonValid = reason.trim().length >= 1 && reason.trim().length <= 200;
  const title = pending.length > 1 ? `${pending.length} requests waiting` : "Block request";
  const pagerBtn =
    "touch-manipulation min-w-[52px] min-h-[52px] flex items-center justify-center rounded-lg border border-border bg-[var(--ghost-bg)] text-text cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

  return (
    <Modal isOpen onClose={() => {}} title={title} size="lg" dismissible={false} panelClassName="br-pulse">
      <div className="space-y-4" aria-live="polite">
        {pending.length > 1 && (
          <div className="flex items-center justify-between gap-3">
            <button type="button" aria-label="Previous request" disabled={pos === 0 || busy} onClick={() => setIndex(pos - 1)} className={pagerBtn}>
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
            <span className="text-lg font-semibold text-text tabular-nums">
              {pos + 1} of {pending.length}
            </span>
            <button type="button" aria-label="Next request" disabled={pos >= pending.length - 1 || busy} onClick={() => setIndex(pos + 1)} className={pagerBtn}>
              <ChevronRight size={24} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="text-center space-y-2">
          <p className="text-2xl sm:text-3xl font-bold uppercase tracking-wide text-text">{current.line} needs</p>
          <p className="text-5xl sm:text-6xl font-extrabold uppercase text-text tabular-nums leading-tight break-words">
            {current.qty} {typeLabel}
          </p>
          {current.size_text && <p className="text-2xl font-semibold text-text break-words">{current.size_text}</p>}
          <div className="flex items-center justify-center gap-3 flex-wrap">
            {current.invoice_number && <span className="text-xl font-semibold text-text">INV {current.invoice_number}</span>}
            {current.needed_by === "asap" ? (
              <span className="px-3 py-1 rounded-lg text-lg font-extrabold tracking-wide bg-[var(--warn-bg)] text-[var(--warn-text)] border-2 border-[var(--warn-text)]">
                ASAP
              </span>
            ) : (
              <span className="px-3 py-1 rounded-lg text-lg font-semibold bg-[var(--ghost-bg)] text-text border border-border">
                {BR_NEEDED_BY_LABELS[current.needed_by as BrNeededBy] ?? current.needed_by}
              </span>
            )}
          </div>
          {current.note && <p className="text-lg text-text break-words">“{current.note}”</p>}
          <p className="text-base text-muted">
            Asked by {current.requested_by_name || "—"} · {relTime(current.requested_at, now)}
          </p>
        </div>

        {declining ? (
          <div className="space-y-2">
            <label htmlFor="br-decline-reason" className="block text-base font-semibold text-text">
              Why can&apos;t you do it?
            </label>
            <textarea
              id="br-decline-reason"
              autoFocus
              maxLength={200}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 bg-[var(--input-bg)] border border-[var(--input-border)] rounded text-lg text-text resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            />
            <div className="flex items-center justify-between text-sm">
              <span className={reasonValid || !reason ? "text-muted" : "text-[var(--danger-ink)]"}>
                {reason.trim() ? "" : "A reason is required."}
              </span>
              <span className="text-muted tabular-nums">{reason.length}/200</span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!reasonValid || busy}
                onClick={() => answer("decline")}
                className="touch-manipulation flex-1 min-h-[56px] bg-[var(--danger-bg)] text-[var(--danger-text)] rounded-lg text-lg font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy ? "Sending…" : "Send"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeclining(false)}
                className="touch-manipulation min-h-[56px] px-6 bg-[var(--ghost-bg)] text-text border border-border rounded-lg text-lg font-semibold cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-50"
              >
                Back
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => answer("accept")}
              className="touch-manipulation flex-[2] min-h-[64px] bg-[var(--primary-bg)] text-[var(--primary-text)] rounded-lg text-xl font-bold cursor-pointer hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              {busy ? "Accepting…" : "Accept"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setDeclining(true)}
              className="touch-manipulation flex-1 min-h-[64px] bg-[var(--ghost-bg)] text-text border-2 border-border rounded-lg text-xl font-semibold cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              Can&apos;t do
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
