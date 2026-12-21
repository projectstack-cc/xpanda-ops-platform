"use client";
// hc-01: Hole Cutter end-of-shift floor count. Panel above the slots: missing-count banner(s), the latest
// count (8-hole, 10-hole, blanks, who, when, shift), a 56 px End-of-shift count button, and the last 10
// counts with Undo while allowed (operator 15 min, cutting manager any time — the server decides
// can_undo). The modal closes only through Save / Cancel; counts start empty (the operator counts fresh),
// the shift is prefilled from the server's default rule (operator's shift, else the clock) and changeable.
import { useCallback, useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { formatEtClock, weekdayShort } from "@/lib/etDateTime";

type Shift = "1st" | "2nd";

interface CountRow {
  id: string;
  count_date: string;
  shift: Shift;
  holed_8: number;
  holed_10: number;
  blanks: number;
  note: string | null;
  operator_name: string | null;
  created_at: string;
  can_undo: boolean;
}

interface State {
  latest: CountRow | null;
  recent: CountRow[];
  missing: { date: string; shift: Shift }[];
  default_shift: Shift;
}

const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const shortDate = (ymd: string) => `${weekdayShort(ymd)} ${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

const BTN_PRIMARY =
  "min-h-[44px] px-4 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const BTN_GHOST =
  "min-h-[44px] px-4 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const INPUT =
  "w-full min-h-[56px] rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-2xl font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--accent)]";

function parseCount(v: string): number | null {
  if (!/^\d{1,4}$/.test(v.trim())) return null;
  return Number(v.trim());
}

export default function HoleCutterCounts({ showToast }: { showToast: (msg: string, ok?: boolean) => void }) {
  const { t } = useLang();
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [h8, setH8] = useState("");
  const [h10, setH10] = useState("");
  const [blanks, setBlanks] = useState("");
  const [shift, setShift] = useState<Shift>("1st");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const shiftLabel = (s: Shift) => t(s === "1st" ? "home.shift1st" : "home.shift2nd");
  const nums = (r: { holed_8: number; holed_10: number; blanks: number }) =>
    fill(t("hc.count.nums"), { a: r.holed_8, b: r.holed_10, c: r.blanks });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/cutting/hc-counts");
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setState({ latest: data.latest, recent: data.recent ?? [], missing: data.missing ?? [], default_shift: data.default_shift ?? "1st" });
        setLoadError(false);
      } else setLoadError(true);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [load]);

  function openModal() {
    setH8("");
    setH10("");
    setBlanks("");
    setNote("");
    setFormError(null);
    setShift(state?.default_shift ?? "1st");
    setOpen(true);
  }

  async function save() {
    const a = parseCount(h8), b = parseCount(h10), c = parseCount(blanks);
    if (a == null || b == null || c == null) {
      setFormError(t("hc.count.invalid"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await fetch("/v2/api/cutting/hc-counts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holed_8: a, holed_10: b, blanks: c, shift, note: note.trim() || null }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        showToast(t("hc.count.saved"));
        setOpen(false);
        await load();
      } else if (res.status === 400) {
        setFormError(t("hc.count.invalid"));
      } else {
        setFormError(t("deduct.error.failed"));
      }
    } catch {
      setFormError(t("deduct.error.network"));
    } finally {
      setSaving(false);
    }
  }

  async function undo(row: CountRow) {
    if (undoing) return;
    setUndoing(row.id);
    try {
      const res = await fetch(`/v2/api/cutting/hc-counts/${row.id}/void`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) showToast(t("hc.count.undone"));
      else if (data?.error === "undo_expired" || data?.error === "undo_not_allowed") showToast(t("deduct.error.undoExpired"), false);
      else if (data?.error === "already_undone") showToast(t("deduct.error.alreadyUndone"), false);
      else showToast(t("deduct.error.undoFailed"), false);
    } catch {
      showToast(t("deduct.error.network"), false);
    } finally {
      setUndoing(null);
      await load();
    }
  }

  return (
    <section aria-labelledby="hc-count-h" className="space-y-3" data-testid="hc-counts">
      {(state?.missing ?? []).map((m) => (
        <div
          key={`${m.date}|${m.shift}`}
          role="alert"
          data-testid="hc-missing"
          className="flex items-start gap-2 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] px-3 py-2.5 text-sm font-semibold"
        >
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {isToday(m.date)
              ? fill(t("hc.count.missingToday"), { shift: shiftLabel(m.shift) })
              : fill(t("hc.count.missingOn"), { shift: shiftLabel(m.shift), date: shortDate(m.date) })}
          </span>
        </div>
      ))}

      <div className="border border-border rounded-lg px-4 py-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="hc-count-h" className="font-semibold text-sm text-text">{t("hc.count.title")}</h3>
            {state?.latest ? (
              <>
                <p className="font-mono tabular-nums text-xl font-semibold text-text mt-1" data-testid="hc-latest">
                  {nums(state.latest)}
                </p>
                <p className="text-xs text-muted mt-0.5">
                  {[
                    shiftLabel(state.latest.shift),
                    `${shortDate(state.latest.count_date)} ${formatEtClock(state.latest.created_at) ?? ""}`.trim(),
                    state.latest.operator_name || "—",
                  ].join(" · ")}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted mt-1">{loadError ? t("hc.count.loadError") : state ? t("hc.count.none") : "…"}</p>
            )}
          </div>
          <button
            type="button"
            onClick={openModal}
            data-testid="hc-count-btn"
            className="min-h-[56px] px-5 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded-lg text-base font-semibold cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {t("hc.count.button")}
          </button>
        </div>

        {state && state.recent.length > 0 && (
          <div>
            <p className="text-xs text-muted uppercase tracking-wide mb-1">{t("hc.count.recent")}</p>
            <ul className="divide-y divide-[var(--line)]" data-testid="hc-recent">
              {state.recent.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-1.5 min-h-[44px]">
                  <div className="min-w-0 text-sm">
                    <span className="text-text font-medium">
                      {shortDate(r.count_date)} · {shiftLabel(r.shift)}
                    </span>
                    <span className="text-muted"> · {formatEtClock(r.created_at)} · {r.operator_name || "—"}</span>
                    <div className="font-mono tabular-nums text-text">{nums(r)}</div>
                    {r.note && <div className="text-xs text-muted truncate">{r.note}</div>}
                  </div>
                  {r.can_undo && (
                    <button type="button" disabled={!!undoing} onClick={() => undo(r)} className={`${BTN_GHOST} shrink-0`}>
                      {t("hc.count.undo")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <Modal isOpen={open} onClose={() => setOpen(false)} title={t("hc.count.modalTitle")} dismissible={false}>
        <div className="space-y-4">
          <p className="-mt-2 text-sm text-muted">{t("hc.count.hint")}</p>
          <div className="grid grid-cols-3 gap-3">
            {([
              ["hc-h8", "hc.count.holed8", h8, setH8],
              ["hc-h10", "hc.count.holed10", h10, setH10],
              ["hc-blanks", "hc.count.blanks", blanks, setBlanks],
            ] as const).map(([id, key, val, set]) => (
              <div key={id} className="min-w-0">
                <label htmlFor={id} className="block text-sm font-medium text-text mb-1">{t(key)}</label>
                <input
                  id={id}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  maxLength={4}
                  value={val}
                  onChange={(e) => { set(e.target.value.replace(/\D/g, "")); setFormError(null); }}
                  className={INPUT}
                />
              </div>
            ))}
          </div>

          <div>
            <p className="block text-sm font-medium text-text mb-1">{t("hc.count.shift")}</p>
            <div role="radiogroup" aria-label={t("hc.count.shift")} className="flex gap-2">
              {(["1st", "2nd"] as Shift[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={shift === s}
                  onClick={() => setShift(s)}
                  className={`flex-1 min-h-[48px] rounded text-sm font-semibold cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                    shift === s
                      ? "bg-[var(--primary-bg)] text-[var(--primary-text)] border-transparent"
                      : "bg-[var(--ghost-bg)] text-text border-border hover:bg-[var(--border-light)]"
                  }`}
                >
                  {shiftLabel(s)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="hc-note" className="block text-sm font-medium text-text mb-1">
              {t("hc.count.note")} <span className="text-xs text-muted font-normal">{t("hc.count.optional")}</span>
            </label>
            <input
              id="hc-note"
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full min-h-[44px] rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>

          {formError && (
            <p role="alert" className="text-sm font-semibold text-[var(--warn-text)] bg-[var(--warn-bg)] border border-[var(--warn-border)] rounded px-3 py-2">
              {formError}
            </p>
          )}

          <div className="flex gap-3 pt-1">
            <button type="button" disabled={saving} onClick={save} className={`flex-1 ${BTN_PRIMARY}`}>
              {saving ? t("deduct.saving") : t("hc.count.save")}
            </button>
            <button type="button" disabled={saving} onClick={() => setOpen(false)} className={BTN_GHOST}>
              {t("hc.count.cancel")}
            </button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

function isToday(ymd: string): boolean {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()) === ymd;
}
