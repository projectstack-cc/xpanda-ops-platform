"use client";
// src/components/admin/chat/MessagesPanel.tsx — chat-04
// Every chat message incl. hidden (GET /v2/api/chat/admin/messages): channel / search (300 ms debounce) / range /
// hidden / reported-only filters, 100 per page with Load more (before = oldest shown). Row actions: Hide (inline
// confirm, existing hide route) and Copy ("[ET time] [channel] author: body"). Bodies are plain text.
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, EyeOff, Flag } from "lucide-react";
import FilterSelect from "@/components/dashboard/FilterSelect";
import { btnSm, errorBannerCls, inputCls } from "@/lib/admin/client";
import { SkelRegion, SkelTable } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";
import {
  chatApi, chipDanger, chipWarn, copyLine, copyText, et, InlineConfirm, RangeFilter, rangeParams, tdCls, thCls,
  type AdminChatMessage, type RangeKey,
} from "./shared";

interface Props {
  channels: { id: string; name: string }[];
  adminName: string;
  toast: (msg: string, ok?: boolean) => void;
}

export default function MessagesPanel({ channels, adminName, toast }: Props) {
  const [channel, setChannel] = useState("");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [range, setRange] = useState<RangeKey>("7d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [hidden, setHidden] = useState<"" | "only" | "none">("");
  const [reportedOnly, setReportedOnly] = useState(false);

  const [rows, setRows] = useState<AdminChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const firstLoad = loading && rows.length === 0 && !error && !loadedOnce;
  const showSkel = useShowSkeleton(firstLoad);
  const reqId = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(id);
  }, [qInput]);

  const channelName = useCallback(
    (m: AdminChatMessage) => channels.find((c) => c.id === m.channel_id)?.name ?? m.channel_name ?? m.channel_id,
    [channels]
  );

  const query = useCallback(
    (before?: string) => {
      const p = new URLSearchParams();
      if (channel) p.set("channel", channel);
      if (q) p.set("q", q);
      const r = rangeParams(range, from, to);
      if (r.from) p.set("from", r.from);
      if (r.to) p.set("to", r.to);
      p.set("hidden", hidden || "all");
      if (reportedOnly) p.set("reported", "1");
      if (before) p.set("before", before);
      return `/v2/api/chat/admin/messages?${p.toString()}`;
    },
    [channel, q, range, from, to, hidden, reportedOnly]
  );

  const loadFirst = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    const r = await chatApi<{ messages: AdminChatMessage[]; has_more: boolean }>("GET", query());
    if (id !== reqId.current) return;
    setLoading(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRows(r.data.messages);
    setHasMore(r.data.has_more);
    setLoadedOnce(true);
  }, [query]);

  useEffect(() => { void loadFirst(); }, [loadFirst]);

  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last) return;
    const id = reqId.current;
    setLoadingMore(true);
    const r = await chatApi<{ messages: AdminChatMessage[]; has_more: boolean }>("GET", query(last.created_at));
    setLoadingMore(false);
    if (id !== reqId.current) return;
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRows((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      return prev.concat(r.data.messages.filter((x) => !seen.has(x.id)));
    });
    setHasMore(r.data.has_more);
  }

  async function hide(m: AdminChatMessage): Promise<boolean> {
    const r = await chatApi<{ hidden_at: string }>("POST", `/v2/api/chat/messages/${encodeURIComponent(m.id)}/hide`);
    if (!r.ok) {
      toast(`Couldn't hide: ${r.error}`, false);
      return false;
    }
    setRows((prev) => prev.map((x) => (x.id === m.id ? { ...x, hidden_at: r.data.hidden_at, hidden_by_name: x.hidden_by_name ?? adminName } : x)));
    return true;
  }

  async function copy(m: AdminChatMessage) {
    const ok = await copyText(copyLine({ created_at: m.created_at, channel: channelName(m), author_name: m.author_name, body: m.body }));
    toast(ok ? "Copied" : "Couldn't copy", ok);
  }

  const statusChips = (m: AdminChatMessage) => (
    <span className="flex flex-wrap gap-1">
      {m.hidden_at && (
        <span className={`${chipWarn} !whitespace-normal`} data-testid="chat-admin-hidden-chip">
          <EyeOff size={11} aria-hidden="true" />
          Hidden{m.hidden_by_name ? ` by ${m.hidden_by_name}` : ""} · {et(m.hidden_at)}
        </span>
      )}
      {m.report_count > 0 && (
        <span className={chipDanger} data-testid="chat-admin-reported-chip">
          <Flag size={11} aria-hidden="true" />
          Reported ×{m.report_count}
        </span>
      )}
    </span>
  );

  const actions = (m: AdminChatMessage) => (
    <span className="flex flex-wrap items-center gap-1.5">
      {!m.hidden_at && (
        <InlineConfirm label="Hide" confirmLabel="Hide" prompt="Hide for everyone?" danger onConfirm={() => hide(m)} testId="chat-admin-hide" />
      )}
      <button type="button" className={btnSm} onClick={() => void copy(m)} data-testid="chat-admin-copy" aria-label="Copy message">
        <span className="inline-flex items-center gap-1"><Copy size={12} aria-hidden="true" />Copy</span>
      </button>
    </span>
  );

  return (
    <div data-testid="chat-admin-messages">
      <div className="p-3 border-b border-[var(--border)] flex flex-wrap items-center gap-2">
        <FilterSelect value={channel} onChange={setChannel} allLabel="All channels" options={channels.map((c) => ({ value: c.id, label: c.name }))} />
        <input
          type="search"
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
          placeholder="Search messages"
          aria-label="Search messages"
          data-testid="chat-admin-search"
          className={`${inputCls} !w-56 md:!min-h-[44px]`}
        />
        <RangeFilter range={range} from={from} to={to} onRange={setRange} onFrom={setFrom} onTo={setTo} />
        <FilterSelect
          value={hidden}
          onChange={(v) => setHidden(v as "" | "only" | "none")}
          allLabel="Hidden + visible"
          options={[{ value: "only", label: "Only hidden" }, { value: "none", label: "Not hidden" }]}
        />
        <label className="inline-flex items-center gap-2 min-h-[44px] px-2 text-xs font-semibold text-text cursor-pointer">
          <input type="checkbox" checked={reportedOnly} onChange={(e) => setReportedOnly(e.target.checked)} className="w-4 h-4 cursor-pointer" data-testid="chat-admin-reported-only" />
          Reported only
        </label>
        <div className="flex-1" />
        <span className="font-mono text-xs text-muted" data-testid="chat-admin-msg-count">
          Showing {rows.length}{hasMore ? "+" : ""}
        </span>
      </div>

      <div className="p-3 space-y-2">
        {error && (
          <div role="alert" className={errorBannerCls}>
            <span>Couldn&apos;t load messages: {error}</span>
            <button type="button" className={btnSm} onClick={() => void loadFirst()}>Retry</button>
          </div>
        )}

        {firstLoad ? (
          showSkel ? (
            <SkelRegion label="Loading messages…">
              <SkelTable rows={8} cols={6} colWidths={["130px", "120px", "150px", "2fr", "1fr", "150px"]}
                headers={["When", "Channel", "Author", "Message", "Status", ""]} headerClassName="py-2 !bg-transparent uppercase tracking-wider" rowH={53} framed={false} />
            </SkelRegion>
          ) : null
        ) : rows.length === 0 ? (
          <p className={`px-3 py-8 text-center text-sm text-muted ${loading ? "opacity-60" : ""}`} data-testid="chat-admin-msg-empty">
            No messages match these filters.
          </p>
        ) : (
          <div className={loading ? "opacity-60" : ""} aria-busy={loading || undefined}>
            {/* md+: table */}
            <table className="hidden md:table w-full text-sm table-fixed">
              <thead className="border-b border-[var(--border)]">
                <tr>
                  <th className={`${thCls} w-[130px]`}>When</th>
                  <th className={`${thCls} w-[120px]`}>Channel</th>
                  <th className={`${thCls} w-[150px]`}>Author</th>
                  <th className={thCls}>Message</th>
                  <th className={`${thCls} w-[190px]`}>Status</th>
                  <th className={`${thCls} w-[170px]`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id} className={`border-b border-[var(--border-light)] ${m.hidden_at ? "bg-[var(--surface-2)]" : ""}`} data-testid="chat-admin-msg-row" data-id={m.id}>
                    <td className={`${tdCls} font-mono text-xs tabular-nums whitespace-nowrap`}>{et(m.created_at)}</td>
                    <td className={`${tdCls} text-xs`}>{channelName(m)}</td>
                    <td className={`${tdCls} group`} title={m.author_id}>
                      <div className="font-semibold text-text">{m.author_name}</div>
                      <div className="font-mono text-[11px] text-muted truncate invisible group-hover:visible">{m.author_id}</div>
                    </td>
                    <td className={`${tdCls} whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-text`} data-testid="chat-admin-msg-body">{m.body}</td>
                    <td className={tdCls}>{statusChips(m)}</td>
                    <td className={`${tdCls} text-right`}>{actions(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* < md: stacked cards */}
            <ul className="md:hidden m-0 p-0 list-none space-y-2">
              {rows.map((m) => (
                <li key={m.id} className={`rounded border border-[var(--card-border)] p-3 space-y-1.5 ${m.hidden_at ? "bg-[var(--surface-2)]" : "bg-[var(--surface)]"}`} data-testid="chat-admin-msg-card">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <span className="font-semibold text-sm text-text" title={m.author_id}>{m.author_name}</span>
                    <span className="text-muted">{channelName(m)}</span>
                    <span className="font-mono tabular-nums text-muted">{et(m.created_at)}</span>
                  </div>
                  <p className="m-0 text-sm text-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.body}</p>
                  {statusChips(m)}
                  {actions(m)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {hasMore && !loading && (
          <div className="flex justify-center pt-2">
            <button type="button" className={btnSm} disabled={loadingMore} onClick={() => void loadMore()} data-testid="chat-admin-msg-more">
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
