"use client";
// src/components/home/ManagerPanels.tsx — home-02
// The manager home's live panels, from GET /v2/api/home/manager (lib/home/manager.ts):
// - KPI row: loads today (· N orders), loaded/shipped "X of Y" + green bar, live loads (hazard stripe), cutting at
//   risk (red above 0), needs attention (red-tinted border above 0). Each tile links to its source page.
// - Shipments: Today / Tomorrow switch + "Logistics →"; rows = time (mono), INV · customer, carrier, loads, status
//   pill (Carrier View vocabulary; Marina "When cut"). A live row gets --warn-bg + the hazard chip. A row opens
//   /v2/logistics (no ?job= deep link exists yet — BACKLOG).
// - Needs attention: kind pill, text, ›; "All clear." when empty.
// - Cutting progress · {shift}: Main / Blue / Cross Cutter / Hole Cutter cards; idle cards muted with their last run.
// Layout: xl (1280+) KPI 5-up, shipments 2/3 beside attention 1/3, cutting 4-up; md–xl KPI 3+2, panels stacked,
// cutting 2-up; phone single column, KPI 2-up, shipment rows stacked. No new colors: badges reuse the existing
// status-pill token pairs.
// Refresh (useManagerHome): every 60 s while the tab is visible, again on becoming visible; no spinner after the first
// load, the last data stays on screen; a failed refresh keeps it and the greeting row shows "Couldn't refresh".
import { useCallback, useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useLang } from "@/components/lang";
import { etDateKey, formatEtClock } from "@/lib/etDateTime";
import { LiveLoadChip, LiveLoadStripe } from "@/components/LiveLoadMarker";
import type { AttentionRow, LineCard, ManagerHome, ShipRow, ShipStatus } from "@/lib/home/manager";

export const MANAGER_REFRESH_MS = 60_000;

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-2";
const CARD = "bg-[var(--surface)] border border-[var(--card-border)] rounded-2xl";
const PILL = "inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap";
const H2 = "m-0 text-[13px] font-semibold uppercase tracking-wider text-muted";

const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
/** `${key}1` when n is 1 (each has a singular string), else `key` filled with n. */
const count = (t: (k: string) => string, key: string, n: number) => (n === 1 ? t(`${key}1`) : fill(t(key), { n }));

// The existing status-pill pairs (CarrierStatusPill / ShipmentRow STATUS_VARIANTS / StatusPill).
const NEUTRAL = "border border-[var(--border)] text-[var(--text-hint)]";
const WARN = "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]";
const SUCCESS = "bg-[var(--success-bg)] text-[var(--success-text)]";
const INFO = "bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)]";
const DANGER = "bg-[var(--danger-bg)] text-[var(--danger-text)]";
const MUTED = "bg-[var(--ghost-bg)] text-[var(--text-muted)] border border-[var(--border)]";

const STATUS_CLS: Record<ShipStatus, string> = {
  not_ready: NEUTRAL, loading: WARN, ready: SUCCESS, shipped: MUTED, marina: INFO,
};
const STATE_CLS: Record<LineCard["state"], string> = { on_track: SUCCESS, at_risk: DANGER, idle: MUTED };

// ------------------------------------------------------------------------------------------------ data

export interface ManagerLoad {
  data: ManagerHome | null;
  /** first load failed with nothing to show */
  error: boolean;
  /** last refresh failed (data kept) */
  stale: boolean;
  /** ET "h:mm" of the last successful load */
  updated: string | null;
}

function etClock(d: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", hour12: true })
    .format(d)
    .replace(/\s?[AP]M$/i, "");
}

export function useManagerHome(enabled: boolean): ManagerLoad {
  const [load, setLoad] = useState<ManagerLoad>({ data: null, error: false, stale: false, updated: null });
  const fetchIt = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/home/manager", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(`home/manager ${res.status}`);
      const { ok: _ok, ...data } = json as ManagerHome & { ok: true };
      setLoad({ data, error: false, stale: false, updated: etClock(new Date()) });
    } catch {
      setLoad((cur) => (cur.data ? { ...cur, stale: true } : { ...cur, error: true }));
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void fetchIt();
    // Paused while hidden: hidden ticks are skipped, and becoming visible refetches straight away.
    const id = setInterval(() => { if (!document.hidden) void fetchIt(); }, MANAGER_REFRESH_MS);
    const onVis = () => { if (!document.hidden) void fetchIt(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [enabled, fetchIt]);
  return load;
}

/** "Updated 7:41" (+ "Couldn't refresh") for the greeting row. */
export function UpdatedNote({ load }: { load: ManagerLoad }) {
  const { t } = useLang();
  if (!load.updated) return null;
  return (
    <span className="text-[13px] text-muted" data-testid="manager-updated" aria-live="polite">
      {fill(t("home.manager.updated"), { t: load.updated })}
      {load.stale && (
        <span className="ml-2 text-danger-ink" data-testid="manager-stale">
          · {t("home.manager.refreshFail")}
        </span>
      )}
    </span>
  );
}

// ------------------------------------------------------------------------------------------------ KPI row

function Kpi({
  href, label, testid, className = "", children, stripe = false,
}: { href: string; label: string; testid: string; className?: string; children: React.ReactNode; stripe?: boolean }) {
  return (
    <a
      href={href}
      data-testid={testid}
      className={[
        "relative overflow-hidden rounded-2xl bg-[var(--surface)] border p-4 no-underline text-text flex flex-col gap-1 min-h-[96px]",
        "transition-shadow hover:shadow-[var(--shadow-md)]", FOCUS, stripe ? "pl-5" : "", className,
      ].join(" ")}
    >
      {stripe && <LiveLoadStripe width={6} />}
      <span className="text-[13px] font-medium text-muted">{label}</span>
      {children}
    </a>
  );
}

const BIG = "text-[28px] font-semibold tracking-tight tabular-nums leading-none";

function KpiRow({ d }: { d: ManagerHome }) {
  const { t } = useLang();
  const k = d.kpi;
  const pct = k.loadsToday > 0 ? Math.min(100, Math.round((k.loadedOrShipped / k.loadsToday) * 100)) : 0;
  const base = "border-[var(--card-border)]";
  return (
    <div className="grid grid-cols-2 md:grid-cols-6 xl:grid-cols-5 gap-3" data-testid="manager-kpis">
      <Kpi href="/v2/logistics" label={t("home.manager.kpi.loadsToday")} testid="kpi-loads" className={`${base} md:col-span-2 xl:col-span-1`}>
        <span className="flex items-baseline gap-2 flex-wrap">
          <span className={BIG}>{k.loadsToday}</span>
          <span className="text-[14px] text-muted">· {count(t, "home.manager.kpi.orders", k.ordersToday)}</span>
        </span>
      </Kpi>
      <Kpi href="/v2/logistics/loading" label={t("home.manager.kpi.loaded")} testid="kpi-loaded" className={`${base} md:col-span-2 xl:col-span-1`}>
        <span className={BIG}>{fill(t("home.manager.kpi.of"), { x: k.loadedOrShipped, y: k.loadsToday })}</span>
        <span className="mt-1.5 h-1.5 w-full rounded-full bg-[var(--ghost-bg)] overflow-hidden" aria-hidden="true">
          <span className="block h-full rounded-full bg-[var(--success-bg)]" style={{ width: `${pct}%` }} />
        </span>
      </Kpi>
      <Kpi href="/v2/logistics" label={t("home.manager.kpi.live")} testid="kpi-live" stripe={k.liveToday > 0} className={`${base} md:col-span-2 xl:col-span-1`}>
        <span className={BIG}>{k.liveToday}</span>
      </Kpi>
      <Kpi href="/v2/cutting" label={t("home.manager.kpi.atRisk")} testid="kpi-risk" className={`${base} md:col-span-3 xl:col-span-1`}>
        <span className={`${BIG} ${k.cuttingAtRisk > 0 ? "text-danger-ink" : ""}`}>{k.cuttingAtRisk}</span>
      </Kpi>
      <Kpi
        href="#home-attention"
        label={t("home.manager.kpi.attention")}
        testid="kpi-attention"
        className={`${k.attention > 0 ? "border-[var(--danger-soft-border)]" : base} col-span-2 md:col-span-3 xl:col-span-1`}
      >
        <span className={`${BIG} ${k.attention > 0 ? "text-danger-ink" : ""}`}>{k.attention}</span>
      </Kpi>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ shipments

function StatusPill({ row }: { row: ShipRow }) {
  const { t } = useLang();
  return <span className={`${PILL} ${STATUS_CLS[row.status]}`} data-status={row.status}>{t(`home.manager.status.${row.status}`)}</span>;
}

function ShipLine({ row }: { row: ShipRow }) {
  const { t } = useLang();
  const loads = row.loads_total === 1 ? t("home.manager.ship.load1") : fill(t("home.manager.ship.loads"), { n: row.loads_total });
  const loaded = row.loads_loaded > 0 && row.loads_loaded < row.loads_total
    ? fill(t("home.manager.ship.loaded"), { x: row.loads_loaded, y: row.loads_total })
    : null;
  return (
    <li>
      <a
        href={row.job_id
          ? `/v2/logistics?job=${encodeURIComponent(row.job_id)}&entry=${encodeURIComponent(row.entry_key)}`
          : "/v2/logistics"}
        data-testid="ship-row"
        data-entry={row.entry_key}
        data-live={row.live ? "1" : "0"}
        className={[
          "grid gap-x-3 gap-y-1 px-4 py-2.5 no-underline text-text min-h-[52px] items-center",
          "grid-cols-[64px_minmax(0,1fr)_auto] md:grid-cols-[72px_minmax(0,1.6fr)_minmax(0,1fr)_96px_auto]",
          row.live ? "bg-[var(--warn-bg)]" : "hover:bg-[var(--ghost-bg)]",
          "rounded-lg", FOCUS,
        ].join(" ")}
      >
        <span className="font-mono tabular-nums text-[14px] font-semibold row-span-2 md:row-span-1 self-start md:self-center">
          {row.status === "marina" ? <span className="text-muted">—</span> : row.time ?? <span className="text-muted">—</span>}
        </span>
        <span className="min-w-0 truncate text-[15px]">
          <span className="font-semibold">INV {row.invoice_number || "—"}</span>
          <span className="text-muted"> · {row.customer || "—"}</span>
        </span>
        <span className="justify-self-end md:order-last"><StatusPill row={row} /></span>
        <span className="min-w-0 truncate text-[13px] text-muted col-start-2 md:col-start-auto flex items-center gap-2 flex-wrap">
          <span className="truncate">{row.customer_pickup ? t("home.manager.ship.pickup") : row.carrier || "—"}</span>
          {row.live && <LiveLoadChip />}
        </span>
        <span className="text-[13px] text-muted tabular-nums col-start-3 md:col-start-auto justify-self-end md:justify-self-start whitespace-nowrap">
          {loaded ?? loads}
          {row.bay != null && <span className="ml-1.5 font-semibold text-text">· {fill(t("home.manager.ship.bay"), { n: row.bay })}</span>}
        </span>
      </a>
    </li>
  );
}

function Shipments({ d }: { d: ManagerHome }) {
  const { t } = useLang();
  const [day, setDay] = useState<"today" | "tomorrow">("today");
  const rows = d.shipments[day];
  return (
    <section aria-labelledby="home-ship-h" data-testid="manager-shipments" className={`${CARD} p-2 md:p-3 min-w-0`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-2">
        <h2 id="home-ship-h" className={H2}>{t("home.manager.ship.title")}</h2>
        <div className="flex items-center gap-3">
          <div role="group" aria-label={t("home.manager.ship.title")} className="inline-flex rounded-lg border border-[var(--input-border)] overflow-hidden">
            {(["today", "tomorrow"] as const).map((k, i) => (
              <button
                key={k}
                type="button"
                aria-pressed={day === k}
                data-day={k}
                onClick={() => setDay(k)}
                className={[
                  "min-h-[36px] px-3 text-[13px] font-semibold border-0 cursor-pointer",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)]",
                  i > 0 ? "border-l border-[var(--input-border)]" : "",
                  day === k ? "bg-[var(--primary-bg)] text-[var(--primary-text)]" : "bg-[var(--surface)] text-text hover:bg-[var(--ghost-bg)]",
                ].join(" ")}
              >
                {t(`home.manager.ship.${k}`)} · {d.shipments[k].length}
              </button>
            ))}
          </div>
          <a href="/v2/logistics" className={`text-[13px] font-semibold text-[var(--link)] no-underline hover:underline rounded ${FOCUS}`}>
            {t("home.manager.ship.logistics")}
          </a>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 px-4 py-6 text-[15px] text-muted">{t("home.manager.ship.none")}</p>
      ) : (
        <ul className="list-none m-0 p-0 flex flex-col gap-0.5">
          {rows.map((r) => <ShipLine key={r.entry_key} row={r} />)}
        </ul>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ attention

function attentionText(t: (k: string) => string, r: AttentionRow): string {
  if (r.label.startsWith("+") && r.count != null) return fill(t("home.manager.att.more"), { n: r.count });
  const n = r.count ?? 0;
  switch (r.kind) {
    case "to_enter": return count(t, "home.manager.att.toEnter", n);
    case "shift_notes": return count(t, "home.manager.att.notes", n);
    case "no_eta": return count(t, "home.manager.att.noEta", n);
    case "bol_email": return count(t, "home.manager.att.bolEmail", n);
    case "delivery_issue": {
      // trk-03: "INV n — refused · load x of y", worded per language.
      if (!r.issue) return r.label;
      const what = r.issue.words.map((w) => t(`home.manager.att.word.${w}`)).join(", ");
      const inv = r.issue.invoice || "—";
      return r.issue.load != null && r.issue.loads
        ? fill(t("home.manager.att.deliveryLoad"), { inv, what, x: r.issue.load, y: r.issue.loads })
        : fill(t("home.manager.att.delivery"), { inv, what });
    }
    default: return r.label;
  }
}

function Attention({ d }: { d: ManagerHome }) {
  const { t } = useLang();
  return (
    <section id="home-attention" aria-labelledby="home-att-h" data-testid="manager-attention" className={`${CARD} p-2 md:p-3 min-w-0 scroll-mt-4`}>
      <h2 id="home-att-h" className={`${H2} px-2 pb-2 pt-1.5`}>{t("home.manager.att.title")}</h2>
      {d.attention.length === 0 ? (
        <p className="m-0 px-2 py-4 text-[15px] text-muted" data-testid="att-clear">{t("home.manager.att.clear")}</p>
      ) : (
        <ul className="list-none m-0 p-0 flex flex-col gap-0.5">
          {d.attention.map((r, i) => (
            <li key={`${r.kind}-${i}`} className="flex items-center gap-1 rounded-lg hover:bg-[var(--ghost-bg)]">
              <a
                href={r.href}
                data-testid="att-row"
                data-kind={r.kind}
                className={`flex-1 min-w-0 flex items-center gap-2.5 px-2 py-2 min-h-[44px] no-underline text-text rounded-lg ${FOCUS}`}
              >
                <span className={`${PILL} ${r.kind === "delivery_issue" ? DANGER : r.kind === "order_change" || r.kind === "shift_risk" ? WARN : NEUTRAL} shrink-0`}>
                  {t(`home.manager.kind.${r.kind}`)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-[14px]">{attentionText(t, r)}</span>
                  {r.detail && r.kind !== "bol_email" && <span className="block truncate text-[12px] text-muted">{r.detail}</span>}
                </span>
                {!r.extra && <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-muted" />}
              </a>
              {r.extra && (
                <a
                  href={r.extra.href}
                  data-testid="att-extra"
                  className={`shrink-0 inline-flex items-center gap-0.5 min-h-[44px] px-2 text-[12px] font-semibold text-[var(--link)] no-underline hover:underline rounded-lg ${FOCUS}`}
                >
                  {t("home.manager.att.reprint")}
                  <ChevronRight size={14} aria-hidden="true" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ cutting

function CutCard({ c }: { c: LineCard }) {
  const { t } = useLang();
  const idle = c.state === "idle";
  const cur = c.current;
  const pct = cur && cur.done != null && cur.total ? Math.min(100, Math.round((cur.done / cur.total) * 100)) : null;
  let lastText: string | null = null;
  if (idle) {
    if (c.last) {
      const key = c.last.complete === true ? "home.manager.cut.lastDone" : c.last.complete === false ? "home.manager.cut.lastStopped" : "home.manager.cut.last";
      lastText = fill(t(key), { label: c.last.label, n: c.last.ago_min });
    } else lastText = t("home.manager.cut.noActivity");
  }
  return (
    <div data-testid="cut-card" data-line={c.line} data-state={c.state} className={`${CARD} p-4 flex flex-col gap-2 min-w-0 ${idle ? "opacity-70" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[15px]">{c.line}</span>
        <span className={`${PILL} ${STATE_CLS[c.state]}`}>{t(`home.manager.state.${c.state}`)}</span>
      </div>
      {cur ? (
        <>
          <div className="min-w-0 truncate text-[14px]">
            {cur.invoice_number && <span className="font-semibold">INV {cur.invoice_number} · </span>}
            <span className={cur.invoice_number ? "text-muted" : ""}>{cur.label}</span>
          </div>
          {pct != null && (
            <div className="flex flex-col gap-1">
              <span className="h-1.5 w-full rounded-full bg-[var(--ghost-bg)] overflow-hidden" aria-hidden="true">
                <span className="block h-full rounded-full bg-[var(--success-bg)]" style={{ width: `${pct}%` }} />
              </span>
              <span className="text-[12px] text-muted tabular-nums">
                {cur.done} / {cur.total} {t(`home.manager.unit.${cur.unit}`)}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-[12px] text-muted tabular-nums">
            <span>{fill(t("home.manager.cut.running"), { n: cur.running_min })}</span>
            {c.jobs_left_this_shift != null && <span>{count(t, "home.manager.cut.left", c.jobs_left_this_shift)}</span>}
          </div>
        </>
      ) : (
        <>
          <div className="text-[14px] text-muted" data-testid="cut-last">{lastText}</div>
          {c.jobs_left_this_shift != null && (
            <div className="text-[12px] text-muted tabular-nums">{count(t, "home.manager.cut.left", c.jobs_left_this_shift)}</div>
          )}
        </>
      )}
      {c.floor_count && <FloorCount fc={c.floor_count} />}
    </div>
  );
}

/** hc-01: Hole Cutter card — latest end-of-shift floor count + amber missing-count lines (from hc_counts). */
function FloorCount({ fc }: { fc: NonNullable<LineCard["floor_count"]> }) {
  const { t } = useLang();
  const shift = (s: "1st" | "2nd") => t(s === "1st" ? "home.shift1st" : "home.shift2nd");
  const today = etDateKey(new Date().toISOString());
  const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
  const l = fc.latest;
  return (
    <div className="flex flex-col gap-1 border-t border-[var(--line)] pt-2" data-testid="hc-floor-count">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">{t("hc.count.title")}</span>
      <span className="text-[13px] tabular-nums">
        {l
          ? fill(t("hc.count.latestHome"), {
              nums: fill(t("hc.count.nums"), { a: l.holed_8, b: l.holed_10, c: l.blanks }),
              shift: shift(l.shift),
              time: `${l.count_date === today ? "" : `${md(l.count_date)} `}${formatEtClock(l.created_at) ?? ""}`,
            })
          : t("hc.count.none")}
      </span>
      {fc.missing.map((m) => (
        <span
          key={`${m.date}|${m.shift}`}
          data-testid="hc-floor-missing"
          className="text-[12px] font-semibold rounded px-2 py-1 bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]"
        >
          {m.date === today
            ? fill(t("hc.count.missingToday"), { shift: shift(m.shift) })
            : fill(t("hc.count.missingOn"), { shift: shift(m.shift), date: md(m.date) })}
        </span>
      ))}
    </div>
  );
}

function Cutting({ d }: { d: ManagerHome }) {
  const { t } = useLang();
  const shiftLabel = d.shift === "1st" ? t("home.shift1st") : d.shift === "2nd" ? t("home.shift2nd") : null;
  return (
    <section aria-labelledby="home-cut-h" data-testid="manager-cutting" className="flex flex-col gap-3">
      <h2 id="home-cut-h" className={H2}>
        <a href="/v2/cutting" className={`text-inherit no-underline hover:underline rounded ${FOCUS}`}>
          {shiftLabel ? fill(t("home.manager.cut.titleShift"), { shift: shiftLabel }) : t("home.manager.cut.title")}
        </a>
      </h2>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {d.cutting.map((c) => <CutCard key={c.line} c={c} />)}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ panels

export default function ManagerPanels({ load }: { load: ManagerLoad }) {
  const { t } = useLang();
  const d = load.data;
  if (!d) {
    return load.error ? (
      <p className="m-0 text-[15px] text-danger-ink" role="status" data-testid="manager-error">{t("home.manager.loadError")}</p>
    ) : (
      <div className="h-24 rounded-2xl bg-[var(--ghost-bg)] animate-pulse motion-reduce:animate-none" aria-busy="true" data-testid="manager-loading" />
    );
  }
  return (
    <div className="flex flex-col gap-5" data-testid="manager-panels">
      <KpiRow d={d} />
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-5 items-start">
        <Shipments d={d} />
        <Attention d={d} />
      </div>
      <Cutting d={d} />
    </div>
  );
}
