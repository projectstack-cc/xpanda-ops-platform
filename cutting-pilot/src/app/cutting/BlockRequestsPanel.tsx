"use client";
// br-02 — Block requests panel at the top of the /v2/cutting left column: "Request blocks"
// button (opens BlockRequestModal), Main/Blue line tabs, and the line's request list from
// GET /v2/api/cutting/block-requests?scope=line (15 s poll while the page is visible).
// Status is always the server's display_status (derived from the live CC assignment).
import { useCallback, useEffect, useMemo, useState } from "react";
import { PackagePlus } from "lucide-react";
import BlockRequestModal from "./BlockRequestModal";
import { BR_LINES, BR_TYPE_LABELS, type BrDisplayStatus, type BrLine, type BrType } from "@/lib/cutting/blockRequests";
import { secondsSince } from "@/lib/time";
import type { CuttingJob } from "./types";

const LINE_KEY = "xpanda_br_line_v1";
const POLL_MS = 15000;

interface LineRequest {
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
  decline_reason: string | null;
  display_status: BrDisplayStatus;
  can_cancel: boolean;
}

const STATUS: Record<BrDisplayStatus, { label: string; cls: string; active: boolean }> = {
  sent: { label: "Sent", cls: "bg-[var(--ghost-bg)] text-text border border-border", active: true },
  accepted: { label: "Accepted", cls: "bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)]", active: true },
  cutting: { label: "Cutting", cls: "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]", active: true },
  done: { label: "Done", cls: "bg-[var(--success-bg)] text-[var(--success-text)] border border-transparent", active: false },
  declined: { label: "Can't do", cls: "bg-[var(--danger-soft-bg)] text-[var(--danger-ink)] border border-[var(--danger-soft-border)]", active: false },
  cancelled: { label: "Cancelled", cls: "bg-[var(--ghost-bg)] text-muted border border-transparent", active: false },
  removed: { label: "Removed", cls: "bg-[var(--ghost-bg)] text-muted border border-transparent", active: false },
};

function relTime(ts: string, nowMs: number): string {
  const s = secondsSince(ts, nowMs);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min ago`;
}

function isLine(v: unknown): v is BrLine {
  return typeof v === "string" && (BR_LINES as readonly string[]).includes(v);
}

interface Props {
  sessionLine: BrLine | null;
  jobs: CuttingJob[];
  showToast: (msg: string, ok?: boolean) => void;
}

export default function BlockRequestsPanel({ sessionLine, jobs, showToast }: Props) {
  const [line, setLine] = useState<BrLine>("Main Line");
  const [userPicked, setUserPicked] = useState(false);
  const [rows, setRows] = useState<LineRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [fetchError, setFetchError] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Line tab: remembered choice, else the operator's session line, else Main Line.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LINE_KEY);
      if (isLine(saved)) {
        setLine(saved);
        setUserPicked(true);
      }
    } catch {
      // storage blocked — fall through to session / default
    }
  }, []);
  useEffect(() => {
    if (!userPicked && sessionLine) setLine(sessionLine);
  }, [sessionLine, userPicked]);

  function pickLine(l: BrLine) {
    setLine(l);
    setUserPicked(true);
    setExpanded(false);
    setConfirmId(null);
    try {
      window.localStorage.setItem(LINE_KEY, l);
    } catch {
      // storage blocked — tab still switches
    }
  }

  const fetchRows = useCallback(async () => {
    const qs = new URLSearchParams({ scope: "line", line });
    try {
      const res = await fetch(`/v2/api/cutting/block-requests?${qs.toString()}`);
      const data = await res.json();
      if (data?.ok) {
        setRows(data.requests ?? []);
        setFetchError(false);
      } else {
        setFetchError(true);
      }
    } catch {
      setFetchError(true); // keep the last list; next tick retries
    } finally {
      setLoaded(true);
      setNow(Date.now());
    }
  }, [line]);

  // 15 s poll while visible; refetch when the tab comes back.
  useEffect(() => {
    setLoaded(false);
    setRows([]);
    fetchRows();
    const t = setInterval(() => {
      if (!document.hidden) fetchRows();
    }, POLL_MS);
    const onVis = () => {
      if (!document.hidden) fetchRows();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchRows]);

  async function cancelRequest(id: string) {
    setCancellingId(id);
    try {
      const res = await fetch(`/v2/api/cutting/block-requests/${encodeURIComponent(id)}/cancel`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        showToast("Request cancelled.");
      } else if (res.status === 409) {
        showToast("This request was already answered.", false);
      } else {
        showToast(data?.error || `Cancel failed (${res.status}).`, false);
      }
    } catch {
      showToast("Network error.", false);
    } finally {
      setCancellingId(null);
      setConfirmId(null);
      fetchRows();
    }
  }

  // Active first (server order = newest first within each group).
  const sorted = useMemo(
    () => [...rows.filter((r) => STATUS[r.display_status]?.active), ...rows.filter((r) => !STATUS[r.display_status]?.active)],
    [rows]
  );
  const activeCount = sorted.filter((r) => STATUS[r.display_status]?.active).length;
  const collapsible = sorted.length > 3;
  const visible = collapsible && !expanded ? [] : sorted;

  return (
    <section aria-label="Block requests" className="px-3 py-3 border-b border-border bg-surface space-y-2">
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        className="touch-manipulation w-full min-h-[48px] flex items-center justify-center gap-2 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded-lg text-base font-semibold cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <PackagePlus size={18} aria-hidden="true" />
        Request blocks
      </button>

      <div className="flex gap-1" role="tablist" aria-label="Request line">
        {BR_LINES.map((l) => (
          <button
            key={l}
            type="button"
            role="tab"
            aria-selected={line === l}
            onClick={() => pickLine(l)}
            className={[
              "touch-manipulation flex-1 min-h-[44px] px-2 rounded text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
              line === l
                ? "bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)]"
                : "bg-[var(--ghost-bg)] text-muted border border-transparent hover:text-text",
            ].join(" ")}
          >
            {l}
          </button>
        ))}
      </div>

      {fetchError && loaded && (
        <p className="text-xs text-[var(--danger-ink)]">Couldn&apos;t refresh requests — retrying.</p>
      )}

      {loaded && sorted.length === 0 && !fetchError && (
        <p className="text-sm text-muted py-1">No requests for {line} in the last 12 hours.</p>
      )}

      {collapsible && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="touch-manipulation w-full min-h-[44px] px-3 flex items-center justify-between rounded bg-[var(--ghost-bg)] text-sm text-text cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <span className="font-semibold">{activeCount} active</span>
          <span className="text-muted">{expanded ? "Hide" : `Show all ${sorted.length}`}</span>
        </button>
      )}

      {visible.length > 0 && (
        <ul className="space-y-1.5">
          {visible.map((r) => {
            const st = STATUS[r.display_status] ?? STATUS.sent;
            const typeLabel = BR_TYPE_LABELS[r.request_type as BrType] ?? r.request_type;
            const firstName = (r.requested_by_name || "").trim().split(/\s+/)[0] || "—";
            return (
              <li key={r.id} className="rounded border border-border bg-[var(--surface-2)] px-2.5 py-2 text-sm">
                <div className="flex items-start gap-2 min-w-0">
                  <span className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-bold ${st.cls}`}>{st.label}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-text break-words">
                      {r.qty} {typeLabel}
                      {r.size_text && <span className="font-normal text-muted"> · {r.size_text}</span>}
                      {r.invoice_number && <span className="font-normal text-muted"> · INV {r.invoice_number}</span>}
                      {r.needed_by === "asap" && (
                        <span className="ml-1.5 align-middle px-1.5 py-px rounded text-[10px] font-bold tracking-wide bg-[var(--warn-bg)] text-[var(--warn-text)]">
                          ASAP
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted">
                      {firstName} · {relTime(r.requested_at, now)}
                    </p>
                  </div>
                </div>
                {r.display_status === "declined" && r.decline_reason && (
                  <p className="mt-1 text-sm text-[var(--danger-ink)] break-words">{r.decline_reason}</p>
                )}
                {r.can_cancel &&
                  (confirmId === r.id ? (
                    <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-text">Cancel this request?</span>
                      <button
                        type="button"
                        disabled={cancellingId === r.id}
                        onClick={() => cancelRequest(r.id)}
                        className="touch-manipulation min-h-[44px] px-4 bg-[var(--danger-bg)] text-[var(--danger-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50"
                      >
                        {cancellingId === r.id ? "Cancelling…" : "Yes"}
                      </button>
                      <button
                        type="button"
                        disabled={cancellingId === r.id}
                        onClick={() => setConfirmId(null)}
                        className="touch-manipulation min-h-[44px] px-4 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-50"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmId(r.id)}
                      className="touch-manipulation mt-1 min-h-[44px] px-3 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      Cancel
                    </button>
                  ))}
              </li>
            );
          })}
        </ul>
      )}

      <BlockRequestModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        sessionLine={sessionLine}
        jobs={jobs}
        onSent={(sentLine) => {
          setModalOpen(false);
          showToast("Request sent to Cross Cutter");
          // Show the line the request went to (a tab switch refetches by itself).
          if (sentLine !== line) pickLine(sentLine);
          else fetchRows();
        }}
      />
    </section>
  );
}
