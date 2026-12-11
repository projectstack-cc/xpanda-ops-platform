"use client";
// src/components/admin/chat/TermsPanel.tsx — chat-04
// The admin filter-word editor (GET/POST /v2/api/chat/admin/terms, DELETE …/terms/:id). Block adds a word on top of
// the built-in lists; Allow lets a built-in word through (false positive). The built-in words are never sent here —
// only their counts. Changes apply on the next message sent (no deploy).
import { useCallback, useEffect, useMemo, useState } from "react";
import { btnPrimary, btnSm, errorBannerCls, inputCls } from "@/lib/admin/client";
import { SkelRegion, SkelTable } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";
import { chatApi, chipDanger, chipSuccess, et, InlineConfirm, tdCls, thCls, type FilterTerm } from "./shared";

const TERM_MAX = 60;
const LANGS: { value: string; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "en", label: "EN" },
  { value: "es", label: "ES" },
  { value: "ht", label: "HT" },
];
const langLabel = (l: string) => LANGS.find((x) => x.value === l)?.label ?? l;

export default function TermsPanel({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const [terms, setTerms] = useState<FilterTerm[]>([]);
  const [seed, setSeed] = useState<{ en: number; es: number; ht: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const showSkel = useShowSkeleton(loading && !seed && !error);

  const [term, setTerm] = useState("");
  const [lang, setLang] = useState("any");
  const [mode, setMode] = useState<"block" | "allow">("block");
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const r = await chatApi<{ admin: FilterTerm[]; seed_counts: { en: number; es: number; ht: number } }>("GET", "/v2/api/chat/admin/terms");
    setLoading(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setTerms(r.data.admin);
    setSeed(r.data.seed_counts);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const clean = term.trim().toLowerCase();
  const valid = clean.length >= 1 && clean.length <= TERM_MAX;

  async function add() {
    if (!valid || adding) return;
    setAdding(true);
    setFormError(null);
    const r = await chatApi<{ term: FilterTerm }>("POST", "/v2/api/chat/admin/terms", { term: clean, lang, mode });
    setAdding(false);
    if (r.ok) {
      setTerms((prev) => [r.data.term, ...prev]);
      setTerm("");
      toast(mode === "block" ? "Blocked — takes effect on the next message." : "Allowed — takes effect on the next message.");
    } else if (r.status === 409) {
      setFormError("Already in the list");
    } else {
      setFormError(r.error);
    }
  }

  async function remove(t: FilterTerm): Promise<boolean> {
    const r = await chatApi("DELETE", `/v2/api/chat/admin/terms/${encodeURIComponent(t.id)}`);
    if (!r.ok && r.status !== 404) {
      toast(`Couldn't remove: ${r.error}`, false);
      return false;
    }
    setTerms((prev) => prev.filter((x) => x.id !== t.id));
    toast("Removed — takes effect on the next message.");
    return true;
  }

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = [...terms].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.term.localeCompare(b.term)));
    return f ? list.filter((t) => t.term.includes(f)) : list;
  }, [terms, filter]);

  const segBtn = (active: boolean) =>
    `min-h-[44px] md:min-h-[36px] px-4 text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
      active ? "bg-[var(--primary-bg)] text-[var(--primary-text)]" : "bg-[var(--surface)] text-text hover:bg-[var(--ghost-bg)]"
    }`;

  return (
    <div data-testid="chat-admin-terms">
      <div className="p-3 border-b border-[var(--border)]">
        <p className="m-0 text-sm text-text" data-testid="chat-admin-seed-summary">
          {seed
            ? <>Built-in lists: <span className="font-mono tabular-nums">{seed.en}</span> English · <span className="font-mono tabular-nums">{seed.es}</span> Spanish · <span className="font-mono tabular-nums">{seed.ht}</span> Kreyòl words (not shown).</>
            : "Built-in lists: loading…"}
        </p>
      </div>

      <div className="p-3 space-y-3">
        {error && (
          <div role="alert" className={errorBannerCls}>
            <span>Couldn&apos;t load filter words: {error}</span>
            <button type="button" className={btnSm} onClick={() => void load()}>Retry</button>
          </div>
        )}

        {/* Add form */}
        <form
          className="rounded border border-[var(--card-border)] bg-[var(--surface-2)] p-3 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-3 md:items-start"
          onSubmit={(e) => { e.preventDefault(); void add(); }}
          data-testid="chat-admin-term-form"
        >
          <label className="block space-y-1">
            <span className="block text-xs font-semibold text-muted">Word or phrase</span>
            <input
              value={term}
              onChange={(e) => { setTerm(e.target.value); setFormError(null); }}
              maxLength={TERM_MAX + 20}
              className={`${inputCls} font-mono`}
              data-testid="chat-admin-term-input"
            />
            <span className={`block text-[11px] font-mono tabular-nums ${clean.length > TERM_MAX ? "text-danger-ink" : "text-muted"}`}>{clean.length} / {TERM_MAX}</span>
          </label>
          <label className="block space-y-1">
            <span className="block text-xs font-semibold text-muted">Language</span>
            <select value={lang} onChange={(e) => setLang(e.target.value)} className={`${inputCls} cursor-pointer`} data-testid="chat-admin-term-lang">
              {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
          </label>
          <div className="space-y-1">
            <span className="block text-xs font-semibold text-muted" id="chat-term-mode">Mode</span>
            <div role="radiogroup" aria-labelledby="chat-term-mode" className="inline-flex rounded border border-[var(--border)] overflow-hidden">
              <button type="button" role="radio" aria-checked={mode === "block"} onClick={() => setMode("block")} className={segBtn(mode === "block")} data-testid="chat-admin-mode-block">Block</button>
              <button type="button" role="radio" aria-checked={mode === "allow"} onClick={() => setMode("allow")} className={`${segBtn(mode === "allow")} border-l border-[var(--border)]`} data-testid="chat-admin-mode-allow">Allow</button>
            </div>
            <span className="block text-[11px] text-muted max-w-[16rem]">
              {mode === "block" ? "Also stop messages with this word." : "Let a built-in word through (false positive)."}
            </span>
          </div>
          <div className="md:pt-5">
            <button type="submit" className={btnPrimary} disabled={!valid || adding} data-testid="chat-admin-term-add">
              {adding ? "Adding…" : "Add"}
            </button>
          </div>
          {formError && (
            <p role="alert" className="m-0 md:col-span-4 text-sm font-semibold text-danger-ink" data-testid="chat-admin-term-error">{formError}</p>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter words"
            aria-label="Filter words"
            className={`${inputCls} !w-56`}
          />
          <div className="flex-1" />
          <span className="font-mono text-xs text-muted">{shown.length} of {terms.length}</span>
        </div>

        {loading && !seed ? (
          showSkel ? (
            <SkelRegion label="Loading filter words…">
              <SkelTable rows={4} cols={6} colWidths={["1.5fr", "90px", "80px", "1fr", "130px", "120px"]}
                headers={["Word", "Mode", "Language", "Added by", "Added", ""]} headerClassName="py-2 !bg-transparent uppercase tracking-wider" rowH={49} framed={false} />
            </SkelRegion>
          ) : null
        ) : shown.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted" data-testid="chat-admin-terms-empty">
            {terms.length === 0 ? "No admin words yet — the built-in lists are in effect." : "No words match."}
          </p>
        ) : (
          <>
            <table className="hidden md:table w-full text-sm">
              <thead className="border-b border-[var(--border)]">
                <tr>
                  <th className={thCls}>Word</th>
                  <th className={thCls}>Mode</th>
                  <th className={thCls}>Language</th>
                  <th className={thCls}>Added by</th>
                  <th className={thCls}>Added</th>
                  <th className={thCls}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id} className="border-b border-[var(--border-light)]" data-testid="chat-admin-term-row">
                    <td className={`${tdCls} font-mono break-all`}>{t.term}</td>
                    <td className={tdCls}><span className={t.mode === "block" ? chipDanger : chipSuccess}>{t.mode === "block" ? "Block" : "Allow"}</span></td>
                    <td className={`${tdCls} text-xs`}>{langLabel(t.lang)}</td>
                    <td className={tdCls}>{t.created_by_name || "—"}</td>
                    <td className={`${tdCls} font-mono text-xs tabular-nums whitespace-nowrap`}>{et(t.created_at)}</td>
                    <td className={`${tdCls} text-right`}>
                      <InlineConfirm label="Remove" confirmLabel="Remove" prompt="Remove?" danger onConfirm={() => remove(t)} testId="chat-admin-term-remove" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="md:hidden m-0 p-0 list-none space-y-2">
              {shown.map((t) => (
                <li key={t.id} className="rounded border border-[var(--card-border)] bg-[var(--surface)] p-3 space-y-1.5" data-testid="chat-admin-term-card">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm text-text break-all">{t.term}</span>
                    <span className={t.mode === "block" ? chipDanger : chipSuccess}>{t.mode === "block" ? "Block" : "Allow"}</span>
                    <span className="text-xs text-muted">{langLabel(t.lang)}</span>
                  </div>
                  <div className="text-xs text-muted">{t.created_by_name || "—"} · <span className="font-mono tabular-nums">{et(t.created_at)}</span></div>
                  <InlineConfirm label="Remove" confirmLabel="Remove" prompt="Remove?" danger onConfirm={() => remove(t)} testId="chat-admin-term-remove" />
                </li>
              ))}
            </ul>
          </>
        )}

        <p className="m-0 pt-1 text-xs text-muted">Changes take effect on the next message sent. No deploy needed.</p>
      </div>
    </div>
  );
}
