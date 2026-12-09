"use client";
// src/app/HomePage.tsx — home-01
// The /v2 platform home. Two layouts:
// - Floor home (default): greeting + big clock + EN/ES/HT, "My day" (own tasks, next safety block, shift-notes
//   callout), then large tiles generated from lib/nav.ts (visibleGroups) — one per item the user can open.
// - Manager home (`home.manager` or Administrator): greeting + quick actions, "My day" only when it has something,
//   the #home-manager-panels slot (home-02 fills it), and "Everything else" (the nav groups as link cards).
// /v2/api/home/me refreshes every 60 s while the tab is visible and again when it becomes visible; the clock re-ticks
// on each minute. Plant time (America/New_York), same as the tasks' "today".
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Anchor, Boxes, Calculator, Calendar, CheckCircle2, ClipboardList, Clock, Columns2, FileCheck, FilePlus, FileSpreadsheet,
  FileStack, Layers, ListChecks, Maximize2, MessageSquare, PackageOpen, PencilLine, Scissors, Settings, Tag, TriangleAlert,
  Truck, Wrench, X, type LucideIcon,
} from "lucide-react";
import { useLang } from "@/components/lang";
import { chooseLang } from "@/components/LangSelect";
import { LANGS, type Lang } from "@/lib/i18n";
import { ADMIN_ITEM, canSeeItem, visibleGroups, type NavIcon, type NavItem, type Perms } from "@/lib/nav";
import type { HomeMe } from "@/lib/home/me";

export const HOME_REFRESH_MS = 60_000;
const TZ = "America/New_York";

const ICONS: Record<NavIcon, LucideIcon> = {
  Anchor, Boxes, Calculator, Calendar, CheckCircle2, ClipboardList, Clock, Columns2, FileCheck, FilePlus, FileSpreadsheet,
  FileStack, Layers, ListChecks, Maximize2, MessageSquare, PackageOpen, PencilLine, Scissors, Settings, Tag, TriangleAlert,
  Truck, Wrench,
};

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-2";
const CARD = "bg-[var(--surface)] border border-[var(--card-border)] rounded-2xl";

const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

// ------------------------------------------------------------------------------------------------ time

interface EtNow { hour: number; clock: string; ampm: string; weekday: number; month: number; day: number }

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function etNow(d: Date): EtNow {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const h12 = Number(get("hour"));
  const ampm = get("dayPeriod").toUpperCase();
  return {
    hour: (h12 % 12) + (ampm === "PM" ? 12 : 0),
    clock: `${h12}:${get("minute")}`,
    ampm,
    weekday: Math.max(0, WD.indexOf(get("weekday"))),
    month: Number(get("month")) - 1,
    day: Number(get("day")),
  };
}

/** Re-renders on every minute boundary. */
function useMinuteClock(): EtNow | null {
  const [now, setNow] = useState<EtNow | null>(null);
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    const tick = () => setNow(etNow(new Date()));
    tick();
    const timeout = setTimeout(() => {
      tick();
      interval = setInterval(tick, 60_000);
    }, 60_000 - (Date.now() % 60_000) + 50);
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return now;
}

// ------------------------------------------------------------------------------------------------ data

type Load = { state: "loading" } | { state: "error"; data: HomeMe | null } | { state: "ok"; data: HomeMe };

function useHomeMe(): Load {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const fetchMe = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/home/me", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(`home/me ${res.status}`);
      setLoad({ state: "ok", data: { tasks: json.tasks ?? [], safety: json.safety ?? null, notes: json.notes ?? null } });
    } catch {
      setLoad((cur) => ({ state: "error", data: cur.state === "loading" ? null : cur.data }));
    }
  }, []);
  useEffect(() => {
    void fetchMe();
    // Paused while hidden: the interval skips hidden ticks, and becoming visible refetches straight away.
    const id = setInterval(() => { if (!document.hidden) void fetchMe(); }, HOME_REFRESH_MS);
    const onVis = () => { if (!document.hidden) void fetchMe(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchMe]);
  return load;
}

// ------------------------------------------------------------------------------------------------ pieces

function LangSwitch({ size }: { size: "lg" | "md" }) {
  const { lang, t } = useLang();
  const h = size === "lg" ? "min-h-[48px] md:min-h-[44px] min-w-[56px] md:min-w-[64px] text-[15px]" : "min-h-[44px] min-w-[52px] text-sm";
  return (
    <div role="group" aria-label={t("home.language")} data-testid="lang-switch" className="inline-flex shrink-0 rounded-xl border border-[var(--input-border)] overflow-hidden">
      {LANGS.map((l: Lang, i) => {
        const on = l === lang;
        return (
          <button
            key={l}
            type="button"
            aria-pressed={on}
            onClick={() => chooseLang(l)}
            className={[
              h, "px-3 font-semibold border-0 cursor-pointer", FOCUS,
              i > 0 ? "border-l border-[var(--input-border)]" : "",
              on ? "bg-[var(--primary-bg)] text-[var(--primary-text)]" : "bg-[var(--surface)] text-text hover:bg-[var(--ghost-bg)]",
            ].join(" ")}
          >
            {l.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}

function AccessDenied({ onClose }: { onClose: () => void }) {
  const { t } = useLang();
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-[var(--danger-soft-border)] bg-[var(--danger-soft-bg)] text-danger-ink px-4 py-2.5 text-[15px]">
      <span>{t("home.accessDenied")}</span>
      <button type="button" onClick={onClose} aria-label={t("home.dismiss")} className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-transparent border-0 text-danger-ink cursor-pointer ${FOCUS}`}>
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

function hasMyDay(d: HomeMe | null): boolean {
  if (!d) return false;
  return d.tasks.length > 0 || !!d.safety?.nextBlock || (d.notes?.unviewed ?? 0) > 0;
}

function MyDay({ load, canJobs }: { load: Load; canJobs: boolean }) {
  const { t } = useLang();
  const data = load.state === "loading" ? null : load.data;
  const notes = data?.notes && data.notes.unviewed > 0 ? data.notes : null;
  const block = data?.safety?.nextBlock ?? null;
  const tasks = data?.tasks ?? [];
  const empty = data !== null && tasks.length === 0 && !block && !notes;

  return (
    <section aria-labelledby="home-myday-h" data-testid="my-day" className={`${CARD} p-4 md:p-5 flex flex-col md:flex-row gap-4 md:gap-6`}>
      <div className="flex-1 min-w-0">
        <h2 id="home-myday-h" className="m-0 mb-3 text-[15px] font-semibold uppercase tracking-wider text-muted">{t("home.myDay")}</h2>
        {load.state === "loading" && <div className="h-16 rounded-lg bg-[var(--ghost-bg)] animate-pulse motion-reduce:animate-none" aria-busy="true" />}
        {load.state === "error" && !data && <p className="m-0 text-[15px] text-danger-ink" role="status">{t("home.loadError")}</p>}
        {empty && <p className="m-0 text-[17px] text-muted" data-testid="nothing-today">{t("home.nothingToday")}</p>}
        {(tasks.length > 0 || block) && (
          <ol className="list-none m-0 p-0 flex flex-col gap-2.5">
            {tasks.map((task) => (
              <li key={task.id} data-testid="my-task" className="flex flex-col sm:flex-row sm:items-baseline gap-x-4 gap-y-0.5 text-[17px] md:text-[18px]">
                <span className={`sm:flex-none sm:w-[120px] text-[15px] font-semibold tabular-nums ${task.slot_label ? "text-[var(--link)]" : "text-muted"}`}>
                  {task.slot_label ?? "—"}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="font-medium">{task.title}</span>
                  {task.with.length > 0 && (
                    <span className="text-[15px] text-muted"> · {fill(t("home.with"), { names: task.with.join(", ") })}</span>
                  )}
                  {task.jobs.length > 0 && (
                    <span className="inline-flex flex-wrap gap-x-2 ml-2 align-baseline">
                      {task.jobs.map((j) =>
                        canJobs ? (
                          <a key={j.job_id} href={`/v2/board?job=${encodeURIComponent(j.job_id)}`} className={`text-[15px] font-semibold text-[var(--link)] no-underline hover:underline rounded ${FOCUS}`}>
                            INV {j.invoice_number}
                          </a>
                        ) : (
                          <span key={j.job_id} className="text-[15px] font-semibold text-muted">INV {j.invoice_number}</span>
                        )
                      )}
                    </span>
                  )}
                </span>
              </li>
            ))}
            {block && (
              <li data-testid="safety-due" className="flex flex-col sm:flex-row sm:items-center gap-x-4 gap-y-1 text-[17px] md:text-[18px]">
                <span className="hidden sm:inline sm:flex-none sm:w-[120px] text-[15px] text-muted">—</span>
                <span className="flex-1 min-w-0">{fill(t("home.safetyDue"), { block: fill(t("home.blockN"), { n: block.n }) })}</span>
                <a href={`/v2/safety/training/${block.id}`} className={`self-start sm:self-auto min-h-[44px] inline-flex items-center px-2 text-[15px] font-semibold text-[var(--link)] no-underline hover:underline rounded-lg ${FOCUS}`}>
                  {t("home.start")}
                </a>
              </li>
            )}
          </ol>
        )}
      </div>
      {notes && (
        <a
          href="/v2/notes"
          data-testid="notes-callout"
          className={`md:flex-none md:w-[300px] rounded-xl bg-[var(--danger-soft-bg)] border border-[var(--danger-soft-border)] p-4 flex flex-col gap-1.5 no-underline text-text hover:opacity-90 ${FOCUS}`}
        >
          <span className="flex items-center justify-between gap-2 text-[15px] font-semibold text-danger-ink">
            {t("home.shiftNotes")}
            <span className="rounded-full px-2.5 bg-[var(--danger-bg)] text-[var(--danger-text)]" data-testid="notes-count">
              {fill(t("home.notesNew"), { n: notes.unviewed })}
            </span>
          </span>
          {notes.latest && <span className="text-[17px] text-text break-words">{notes.latest}</span>}
          <span className="text-sm text-muted">{t("home.notesTap")}</span>
        </a>
      )}
    </section>
  );
}

interface TileItem { item: NavItem; groupId: string }

function Tile({ entry, filled }: { entry: TileItem; filled: boolean }) {
  const { t } = useLang();
  const Icon = ICONS[entry.item.icon];
  const label = tr(t, `home.item.${entry.item.href}`, entry.item.label);
  const group = tr(t, `home.group.${entry.groupId}`, entry.groupId);
  return (
    <a
      href={entry.item.href}
      data-testid="home-tile"
      data-href={entry.item.href}
      className={[
        "rounded-2xl p-4 md:p-5 no-underline flex flex-row items-center gap-4 min-h-[64px] sm:flex-col sm:items-start sm:justify-between sm:min-h-[128px] lg:min-h-[140px]",
        "transition-[box-shadow,border-color] hover:shadow-[var(--shadow-md)]", FOCUS,
        filled ? "bg-[var(--primary-bg)] text-[var(--primary-text)]" : "bg-[var(--surface)] border border-[var(--card-border)] text-text hover:border-[var(--input-border)]",
      ].join(" ")}
    >
      <Icon size={32} strokeWidth={1.6} aria-hidden="true" className={filled ? "shrink-0" : "shrink-0 text-[var(--link)]"} />
      <span className="min-w-0">
        <span className="block text-[19px] sm:text-[22px] font-semibold leading-tight">{label}</span>
        <span className={`block text-[14px] sm:text-[15px] ${filled ? "opacity-75" : "text-muted"}`}>{group}</span>
      </span>
    </a>
  );
}

/** t() returns the key itself when it's missing; fall back to the English nav label then. */
function tr(t: (k: string) => string, key: string, fallback: string): string {
  const v = t(key);
  return v === key ? fallback : v;
}

const TILE_GRID = "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4";

function Tiles({ isAdmin, permissions }: { isAdmin: boolean; permissions: Perms }) {
  const { t } = useLang();
  const groups = visibleGroups(isAdmin, permissions);
  const showAdmin = canSeeItem(ADMIN_ITEM, isAdmin, permissions);
  const flat: TileItem[] = groups.flatMap((g) => g.items.map((item) => ({ item, groupId: g.id })));
  if (showAdmin) flat.push({ item: ADMIN_ITEM, groupId: "admin" });
  if (flat.length === 0) return null;
  const first = flat[0].item.href;

  if (flat.length <= 8) {
    return (
      <nav aria-label={t("home.openModule")} className={TILE_GRID} data-testid="home-tiles">
        {flat.map((e) => <Tile key={e.item.href} entry={e} filled={e.item.href === first} />)}
      </nav>
    );
  }
  const sections = [...groups.map((g) => ({ id: g.id, items: flat.filter((e) => e.groupId === g.id) })), ...(showAdmin ? [{ id: "admin", items: flat.filter((e) => e.groupId === "admin") }] : [])];
  return (
    <nav aria-label={t("home.openModule")} className="flex flex-col gap-5" data-testid="home-tiles">
      {sections.map((s) => (
        <section key={s.id} aria-labelledby={`home-tiles-${s.id}`} className="flex flex-col gap-2.5">
          <h2 id={`home-tiles-${s.id}`} className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted">
            {tr(t, `home.group.${s.id}`, s.id)}
          </h2>
          <div className={TILE_GRID}>
            {s.items.map((e) => <Tile key={e.item.href} entry={e} filled={e.item.href === first} />)}
          </div>
        </section>
      ))}
    </nav>
  );
}

function EverythingElse({ isAdmin, permissions }: { isAdmin: boolean; permissions: Perms }) {
  const { t } = useLang();
  const groups = visibleGroups(isAdmin, permissions);
  const showAdmin = canSeeItem(ADMIN_ITEM, isAdmin, permissions);
  const cards = [
    ...groups.map((g) => ({ id: g.id, items: g.items })),
    ...(showAdmin ? [{ id: "admin", items: [ADMIN_ITEM] }] : []),
  ];
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="home-else-h" data-testid="everything-else" className="flex flex-col gap-3">
      <h2 id="home-else-h" className="m-0 mt-1 text-[13px] font-semibold uppercase tracking-wider text-muted">{t("home.everythingElse")}</h2>
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">
        {cards.map((c) => (
          <div key={c.id} data-testid="else-card" data-group={c.id} className={`${CARD} rounded-xl px-4 py-3.5 ${c.id === "admin" ? "self-start" : ""}`}>
            <div className="font-semibold text-sm mb-1">{tr(t, `home.group.${c.id}`, c.id)}</div>
            <ul className="list-none m-0 p-0">
              {c.items.map((i) => (
                <li key={i.href}>
                  <a href={i.href} className={`flex items-center min-h-[36px] text-sm text-[var(--link)] no-underline hover:underline rounded ${FOCUS}`}>
                    {tr(t, `home.item.${i.href}`, i.label)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ page

export interface HomePageProps {
  firstName: string;
  roleName: string;
  shift: string | null;
  isAdmin: boolean;
  permissions: Perms;
  isManager: boolean;
  accessDenied: boolean;
}

export default function HomePage({ firstName, roleName, shift, isAdmin, permissions, isManager, accessDenied }: HomePageProps) {
  const { t } = useLang();
  const now = useMinuteClock();
  const load = useHomeMe();
  const [denied, setDenied] = useState(accessDenied);

  // Legacy parity: the access-denied banner shows once, and the URL drops ?access_denied.
  useEffect(() => {
    if (accessDenied) history.replaceState(null, "", "/v2/");
  }, [accessDenied]);

  const can = useCallback((key: string) => isAdmin || !!permissions?.[key]?.view, [isAdmin, permissions]);
  const shiftLabel = shift === "1st" ? t("home.shift1st") : shift === "2nd" ? t("home.shift2nd") : shift?.trim() || null;
  const dateLabel = useMemo(
    () => (now ? fill(t("home.dateFmt"), { wd: t(`home.wd${now.weekday}`), mo: t(`home.mo${now.month}`), d: now.day }) : ""),
    [now, t]
  );

  if (isManager) {
    const greetKey = !now ? "home.goodMorning" : now.hour < 12 ? "home.goodMorning" : now.hour < 17 ? "home.goodAfternoon" : "home.goodEvening";
    const actions = [
      { key: "orders", href: "/v2/orders", label: t("home.newOrder"), primary: true },
      { key: "schedule.desk", href: "/v2/schedule/desk", label: tr(t, "home.item./v2/schedule/desk", "Schedule desk"), primary: false },
      { key: "logistics.load-builder", href: "/v2/logistics/load-builder", label: tr(t, "home.item./v2/logistics/load-builder", "Load Builder"), primary: false },
    ].filter((a) => can(a.key));
    const data = load.state === "loading" ? null : load.data;
    return (
      <main className="w-full max-w-[1360px] mx-auto px-4 md:px-6 pt-6 pb-12 flex flex-col gap-5" data-testid="home-manager">
        {denied && <AccessDenied onClose={() => setDenied(false)} />}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-medium text-muted" data-testid="home-meta">
              {[dateLabel, shiftLabel, now ? `${now.clock} ${now.ampm}` : ""].filter(Boolean).join(" · ")}
            </p>
            <h1 className="m-0 mt-1 text-[26px] font-semibold tracking-tight">{fill(t(greetKey), { name: firstName })}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LangSwitch size="md" />
            {actions.length > 0 && (
              <div role="group" aria-label={t("home.quickActions")} className="flex flex-wrap gap-2" data-testid="quick-actions">
                {actions.map((a) => (
                  <a
                    key={a.href}
                    href={a.href}
                    className={[
                      "min-h-[44px] inline-flex items-center px-4 rounded-lg text-sm font-semibold no-underline", FOCUS,
                      a.primary ? "bg-[var(--primary-bg)] text-[var(--primary-text)] hover:opacity-90" : "border border-[var(--input-border)] bg-[var(--surface)] text-text hover:bg-[var(--ghost-bg)]",
                    ].join(" ")}
                  >
                    {a.label}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>

        {hasMyDay(data) && <MyDay load={load} canJobs={can("jobs")} />}

        {/* home-02: the live panels (KPI row, today's shipments, needs attention, cutting) render into this slot
            from GET /v2/api/home/manager. Renders nothing in home-01 (display: contents → no box, no gap). */}
        <div id="home-manager-panels" className="contents" />

        <EverythingElse isAdmin={isAdmin} permissions={permissions} />
      </main>
    );
  }

  return (
    <main className="w-full max-w-[1320px] mx-auto px-4 md:px-7 pt-5 md:pt-6 pb-10 flex flex-col gap-5" data-testid="home-floor">
      {denied && <AccessDenied onClose={() => setDenied(false)} />}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="m-0 text-[26px] md:text-[30px] font-semibold tracking-tight">{fill(t("home.hi"), { name: firstName })}</h1>
          <p className="m-0 mt-1 text-[15px] md:text-base text-muted" data-testid="home-meta">
            {[roleName, shiftLabel, dateLabel].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <LangSwitch size="lg" />
          <div className="text-[34px] md:text-[40px] font-semibold tracking-tight tabular-nums leading-none" data-testid="home-clock" aria-live="off">
            {now ? (
              <>
                {now.clock} <span className="text-[18px] md:text-[20px] text-muted">{now.ampm}</span>
              </>
            ) : (
              <span className="invisible">0:00</span>
            )}
          </div>
        </div>
      </div>

      <MyDay load={load} canJobs={can("jobs")} />

      <Tiles isAdmin={isAdmin} permissions={permissions} />
    </main>
  );
}
