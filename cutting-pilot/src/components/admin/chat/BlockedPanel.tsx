"use client";
// src/components/admin/chat/BlockedPanel.tsx — chat-04
// Blocked send attempts (GET /v2/api/chat/admin/blocked) with the matched words as chips, range filter, 100 per page
// + Load more. "Allow a word…" posts an admin allow term (lang any) for one matched word — the quick fix for a
// false positive; it takes effect on the next send (the send path's filter cache keys on the terms table).
import { useCallback, useEffect, useRef, useState } from "react";
import { btnSm, errorBannerCls } from "@/lib/admin/client";
import { SkelRegion, SkelTable } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";
import { chatApi, chipDanger, et, RangeFilter, rangeParams, tdCls, thCls, type BlockedAttempt, type RangeKey } from "./shared";

interface Props {
  channels: { id: string; name: string }[];
  toast: (msg: string, ok?: boolean) => void;
}

function AllowPicker({ words, toast }: { words: string[]; toast: Props["toast"] }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (words.length === 0) return null;
  if (!open) {
    return (
      <button type="button" className={btnSm} onClick={() => setOpen(true)} data-testid="chat-admin-allow-open">
        Allow a word…
      </button>
    );
  }
  async function allow(w: string) {
    setBusy(w);
    const r = await chatApi("POST", "/v2/api/chat/admin/terms", { term: w, lang: "any", mode: "allow" });
    setBusy(null);
    if (r.ok) {
      toast("Allowed — takes effect on the next message.");
      setOpen(false);
    } else if (r.status === 409) {
      toast("Already allowed");
      setOpen(false);
    } else {
      toast(`Couldn't allow: ${r.error}`, false);
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid="chat-admin-allow-picker">
      <span className="text-xs text-muted">Allow:</span>
      {words.map((w) => (
        <button key={w} type="button" className={`${btnSm} font-mono`} disabled={busy !== null} onClick={() => void allow(w)} data-testid="chat-admin-allow-word">
          {w}
        </button>
      ))}
      <button type="button" className={btnSm} onClick={() => setOpen(false)}>Cancel</button>
    </span>
  );
}

export default function BlockedPanel({ channels, toast }: Props) {
  const [range, setRange] = useState<RangeKey>("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState<BlockedAttempt[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const firstLoad = loading && rows.length === 0 && !error && !loadedOnce;
  const showSkel = useShowSkeleton(firstLoad);
  const reqId = useRef(0);

  const channelName = (b: BlockedAttempt) => channels.find((c) => c.id === b.channel_id)?.name ?? b.channel_name ?? b.channel_id;

  const query = useCallback(
    (before?: string) => {
      const p = new URLSearchParams();
      const r = rangeParams(range, from, to);
      if (r.from) p.set("from", r.from);
      if (r.to) p.set("to", r.to);
      if (before) p.set("before", before);
      return `/v2/api/chat/admin/blocked?${p.toString()}`;
    },
    [range, from, to]
  );

  const loadFirst = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    const r = await chatApi<{ attempts: BlockedAttempt[]; has_more: boolean }>("GET", query());
    if (id !== reqId.current) return;
    setLoading(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRows(r.data.attempts);
    setHasMore(r.data.has_more);
    setLoadedOnce(true);
  }, [query]);

  useEffect(() => { void loadFirst(); }, [loadFirst]);

  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last) return;
    const id = reqId.current;
    setLoadingMore(true);
    const r = await chatApi<{ attempts: BlockedAttempt[]; has_more: boolean }>("GET", query(last.created_at));
    setLoadingMore(false);
    if (id !== reqId.current) return;
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRows((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      return prev.concat(r.data.attempts.filter((x) => !seen.has(x.id)));
    });
    setHasMore(r.data.has_more);
  }

  const chips = (b: BlockedAttempt) => (
    <span className="flex flex-wrap gap-1">
      {b.matched.map((w) => (
        <span key={w} className={`${chipDanger} font-mono`} data-testid="chat-admin-matched">{w}</span>
      ))}
    </span>
  );

  return (
    <div data-testid="chat-admin-blocked">
      <div className="p-3 border-b border-[var(--border)] flex flex-wrap items-center gap-2">
        <RangeFilter range={range} from={from} to={to} onRange={setRange} onFrom={setFrom} onTo={setTo} />
        <div className="flex-1" />
        <span className="font-mono text-xs text-muted">Showing {rows.length}{hasMore ? "+" : ""}</span>
      </div>

      <div className="p-3 space-y-2">
        <p className="m-0 text-xs text-muted">
          People were shown &ldquo;Message not sent — reword it.&rdquo; They never see which word matched.
        </p>
        {error && (
          <div role="alert" className={errorBannerCls}>
            <span>Couldn&apos;t load blocked attempts: {error}</span>
            <button type="button" className={btnSm} onClick={() => void loadFirst()}>Retry</button>
          </div>
        )}

        {firstLoad ? (
          showSkel ? (
            <SkelRegion label="Loading blocked attempts…">
              <SkelTable rows={6} cols={5} colWidths={["130px", "120px", "150px", "2fr", "1fr"]}
                headers={["When", "Channel", "Author", "Attempted text", "Matched"]} headerClassName="py-2 !bg-transparent uppercase tracking-wider" rowH={53} framed={false} />
            </SkelRegion>
          ) : null
        ) : rows.length === 0 ? (
          <p className={`px-3 py-8 text-center text-sm text-muted ${loading ? "opacity-60" : ""}`}>No blocked attempts in this range.</p>
        ) : (
          <div className={loading ? "opacity-60" : ""} aria-busy={loading || undefined}>
            <table className="hidden md:table w-full text-sm table-fixed">
              <thead className="border-b border-[var(--border)]">
                <tr>
                  <th className={`${thCls} w-[130px]`}>When</th>
                  <th className={`${thCls} w-[120px]`}>Channel</th>
                  <th className={`${thCls} w-[150px]`}>Author</th>
                  <th className={thCls}>Attempted text</th>
                  <th className={`${thCls} w-[260px]`}>Matched</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id} className="border-b border-[var(--border-light)]" data-testid="chat-admin-blocked-row">
                    <td className={`${tdCls} font-mono text-xs tabular-nums whitespace-nowrap`}>{et(b.created_at)}</td>
                    <td className={`${tdCls} text-xs`}>{channelName(b)}</td>
                    <td className={`${tdCls} font-semibold`} title={b.author_id}>{b.author_name}</td>
                    <td className={`${tdCls} whitespace-pre-wrap break-words [overflow-wrap:anywhere]`}>{b.body}</td>
                    <td className={`${tdCls} space-y-1.5`}>
                      {chips(b)}
                      <AllowPicker words={b.matched} toast={toast} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="md:hidden m-0 p-0 list-none space-y-2">
              {rows.map((b) => (
                <li key={b.id} className="rounded border border-[var(--card-border)] bg-[var(--surface)] p-3 space-y-1.5" data-testid="chat-admin-blocked-card">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <span className="font-semibold text-sm text-text" title={b.author_id}>{b.author_name}</span>
                    <span className="text-muted">{channelName(b)}</span>
                    <span className="font-mono tabular-nums text-muted">{et(b.created_at)}</span>
                  </div>
                  <p className="m-0 text-sm text-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{b.body}</p>
                  {chips(b)}
                  <AllowPicker words={b.matched} toast={toast} />
                </li>
              ))}
            </ul>
          </div>
        )}

        {hasMore && !loading && (
          <div className="flex justify-center pt-2">
            <button type="button" className={btnSm} disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
