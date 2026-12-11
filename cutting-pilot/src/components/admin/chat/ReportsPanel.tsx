"use client";
// src/components/admin/chat/ReportsPanel.tsx — chat-04
// Reports (GET /v2/api/chat/admin/reports?status=open|resolved|all) as cards: reported time, reporter, reason, and the
// reported message (or "Message purged"). Resolve (inline confirm) moves an open card out of the Open view and tells
// the parent (tab chip); Hide message uses the existing hide route; Copy adds "Reported by {name}: {reason}".
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Copy, EyeOff, Flag } from "lucide-react";
import FilterSelect from "@/components/dashboard/FilterSelect";
import { btnSm, errorBannerCls } from "@/lib/admin/client";
import { SkelCards, SkelRegion } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";
import { chatApi, chipMuted, chipSuccess, chipWarn, copyLine, copyText, et, InlineConfirm, type ChatReport } from "./shared";

interface Props {
  channels: { id: string; name: string }[];
  adminName: string;
  toast: (msg: string, ok?: boolean) => void;
  onReportsChanged: () => void;
}

type Status = "open" | "resolved" | "all";

export default function ReportsPanel({ channels, adminName, toast, onReportsChanged }: Props) {
  const [status, setStatus] = useState<Status>("open");
  const [rows, setRows] = useState<ChatReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const firstLoad = loading && rows.length === 0 && !error && !loadedOnce;
  const showSkel = useShowSkeleton(firstLoad);
  const reqId = useRef(0);

  const channelName = (id: string, fallback: string | null) => channels.find((c) => c.id === id)?.name ?? fallback ?? id;

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    const r = await chatApi<{ reports: ChatReport[] }>("GET", `/v2/api/chat/admin/reports?status=${status}`);
    if (id !== reqId.current) return;
    setLoading(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRows(r.data.reports);
    setLoadedOnce(true);
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  async function resolve(rep: ChatReport): Promise<boolean> {
    const r = await chatApi<{ resolved_at: string; resolved_by_name: string }>("POST", `/v2/api/chat/admin/reports/${encodeURIComponent(rep.id)}/resolve`);
    if (!r.ok) {
      toast(`Couldn't resolve: ${r.error}`, false);
      return false;
    }
    setRows((prev) =>
      status === "open"
        ? prev.filter((x) => x.id !== rep.id)
        : prev.map((x) => (x.id === rep.id ? { ...x, resolved_at: r.data.resolved_at, resolved_by_name: r.data.resolved_by_name } : x))
    );
    toast("Resolved");
    onReportsChanged();
    return true;
  }

  async function hideMessage(rep: ChatReport): Promise<boolean> {
    if (!rep.message) return false;
    const mid = rep.message.id;
    const r = await chatApi<{ hidden_at: string }>("POST", `/v2/api/chat/messages/${encodeURIComponent(mid)}/hide`);
    if (!r.ok) {
      toast(`Couldn't hide: ${r.error}`, false);
      return false;
    }
    // One message can carry several reports: update every card that shows it.
    setRows((prev) =>
      prev.map((x) =>
        x.message && x.message.id === mid
          ? { ...x, message: { ...x.message, hidden: true, hidden_at: r.data.hidden_at, hidden_by_name: x.message.hidden_by_name ?? adminName } }
          : x
      )
    );
    toast("Message hidden");
    return true;
  }

  async function copy(rep: ChatReport) {
    const m = rep.message;
    const head = m
      ? copyLine({ created_at: m.created_at, channel: channelName(m.channel_id, m.channel_name), author_name: m.author_name, body: m.body })
      : "[Message purged]";
    const ok = await copyText(`${head}\nReported by ${rep.reporter_name}: ${rep.reason || "No reason given"}`);
    toast(ok ? "Copied" : "Couldn't copy", ok);
  }

  return (
    <div data-testid="chat-admin-reports">
      <div className="p-3 border-b border-[var(--border)] flex flex-wrap items-center gap-2">
        {/* FilterSelect's leading all-option ("") maps to status=all. */}
        <FilterSelect
          value={status === "all" ? "" : status}
          onChange={(v) => setStatus((v || "all") as Status)}
          allLabel="All reports"
          options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }]}
        />
        <div className="flex-1" />
        <span className="font-mono text-xs text-muted">{rows.length} {rows.length === 1 ? "report" : "reports"}</span>
      </div>

      <div className="p-3 space-y-2">
        {error && (
          <div role="alert" className={errorBannerCls}>
            <span>Couldn&apos;t load reports: {error}</span>
            <button type="button" className={btnSm} onClick={() => void load()}>Retry</button>
          </div>
        )}

        {firstLoad ? (
          showSkel ? (
            <SkelRegion label="Loading reports…">
              <SkelCards count={3} h={150} />
            </SkelRegion>
          ) : null
        ) : rows.length === 0 ? (
          <p className={`px-3 py-8 text-center text-sm text-muted ${loading ? "opacity-60" : ""}`} data-testid="chat-admin-reports-empty">
            {status === "open" ? "No open reports." : "No reports."}
          </p>
        ) : (
          <ul className={`m-0 p-0 list-none grid grid-cols-1 lg:grid-cols-2 gap-3 ${loading ? "opacity-60" : ""}`} aria-busy={loading || undefined}>
            {rows.map((rep) => {
              const m = rep.message;
              return (
                <li key={rep.id} className="rounded border border-[var(--card-border)] bg-[var(--surface)] p-3 space-y-2.5" data-testid="chat-admin-report-card" data-id={rep.id}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <Flag size={13} aria-hidden="true" className="text-danger-ink" />
                    <span className="font-semibold text-sm text-text">{rep.reporter_name}</span>
                    <span className="text-muted">reported</span>
                    <span className="font-mono tabular-nums text-muted">{et(rep.created_at)}</span>
                    {rep.resolved_at && (
                      <span className={chipSuccess} data-testid="chat-admin-resolved-chip">
                        <CheckCircle2 size={11} aria-hidden="true" />
                        Resolved{rep.resolved_by_name ? ` by ${rep.resolved_by_name}` : ""} · {et(rep.resolved_at)}
                      </span>
                    )}
                  </div>
                  <p className={`m-0 text-sm ${rep.reason ? "text-text" : "text-muted italic"}`}>
                    {rep.reason ? `“${rep.reason}”` : "No reason given"}
                  </p>
                  {m ? (
                    <div className="rounded border border-[var(--border)] bg-[var(--surface-2)] p-2.5 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                        <span className="font-semibold text-text" title={m.author_id}>{m.author_name}</span>
                        <span className="text-muted">{channelName(m.channel_id, m.channel_name)}</span>
                        <span className="font-mono tabular-nums text-muted">{et(m.created_at)}</span>
                        {m.hidden && (
                          <span className={chipWarn} data-testid="chat-admin-report-hidden">
                            <EyeOff size={11} aria-hidden="true" />
                            Hidden{m.hidden_by_name ? ` by ${m.hidden_by_name}` : ""}
                          </span>
                        )}
                      </div>
                      <p className="m-0 text-sm text-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.body}</p>
                    </div>
                  ) : (
                    <p className={`${chipMuted} !text-xs`} data-testid="chat-admin-purged">Message purged</p>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!rep.resolved_at && (
                      <InlineConfirm label="Resolve" confirmLabel="Resolve" prompt="Mark resolved?" onConfirm={() => resolve(rep)} testId="chat-admin-resolve" />
                    )}
                    {m && !m.hidden && (
                      <InlineConfirm label="Hide message" confirmLabel="Hide" prompt="Hide for everyone?" danger onConfirm={() => hideMessage(rep)} testId="chat-admin-report-hide" />
                    )}
                    <button type="button" className={btnSm} onClick={() => void copy(rep)} data-testid="chat-admin-report-copy">
                      <span className="inline-flex items-center gap-1"><Copy size={12} aria-hidden="true" />Copy</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
