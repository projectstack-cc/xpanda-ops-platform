"use client";
// src/components/changeAlerts/ChangeBanner.tsx
// chg-02: the sticky "orders changed" warning banner (Steve: a banner that sticks out, not a widget).
// Renders nothing without open alerts. One row (a button) per job, newest first: INV · customer, the
// latest summary (+k more), relative time, who. More than 3 jobs → 3 + "Show all n", expanding inside
// the banner, which scrolls within itself past ~6 rows (max 40vh). The caller places it (sticky) and
// decides what a row click does. Reused by chg-03 (logistics) with its own title.
// chg-03: team="logistics" adds a "Reprint BOL" tag (open `bol` alerts) and a "Lines" tag (open `lines`
// alerts) to each row. Without `team` (Job Board) rows render exactly as in chg-02.
import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { openAlertsOf, relativeTime, type ChangeTeam, type JobAlerts } from "@/lib/changeAlerts/types";

const COLLAPSED = 3;
const tagCls =
  "ml-2 shrink-0 inline-flex items-center px-1.5 py-px rounded border border-[var(--warn-border)] bg-surface text-[11px] font-bold align-middle whitespace-nowrap";

export default function ChangeBanner({
  jobs,
  title,
  onOpen,
  className = "",
  team,
}: {
  jobs: JobAlerts[];
  /** e.g. n => `${n} orders changed: check before cutting` */
  title: (n: number) => string;
  onOpen: (jobId: string) => void;
  className?: string;
  /** chg-03: "logistics" shows the per-row Reprint BOL / Lines tags. */
  team?: ChangeTeam;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = jobs.filter((j) => openAlertsOf(j).length > 0);
  // Renders nothing when empty (no layout shift on the board). role=status / aria-live announce it.
  if (!rows.length) return null;
  const shown = expanded ? rows : rows.slice(0, COLLAPSED);
  const now = Date.now();
  return (
    <div role="status" aria-live="polite" className={className}>
      <div
          data-change-banner=""
          className="rounded-xl border-2 border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] shadow-sm"
        >
          <div className="flex items-start gap-2.5 px-4 pt-3 pb-1">
            <AlertTriangle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-sm font-bold">{title(rows.length)}</p>
          </div>
          <ul className="max-h-[40vh] overflow-y-auto px-2 pb-2">
            {shown.map((j) => {
              const list = openAlertsOf(j);
              const latest = list[0];
              const more = list.length - 1;
              const who = latest.created_by_name;
              return (
                <li key={j.job_id}>
                  <button
                    type="button"
                    onClick={() => onOpen(j.job_id)}
                    className="w-full min-h-[48px] md:min-h-[40px] rounded-lg px-2 py-1.5 text-left cursor-pointer hover:bg-[var(--ghost-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                  >
                    <span className="flex items-center min-w-0 text-sm font-semibold">
                      <span className="truncate">
                        {j.invoice_number ? `INV ${j.invoice_number}` : "No INV"} · {j.customer || "Untitled order"}
                      </span>
                      {team === "logistics" && j.bol.length > 0 && <span className={tagCls}>Reprint BOL</span>}
                      {team === "logistics" && j.lines.length > 0 && <span className={tagCls}>Lines</span>}
                    </span>
                    <span className="flex flex-wrap items-baseline gap-x-2 text-xs">
                      <span className="min-w-0">
                        {latest.summary}
                        {more > 0 && <span className="font-semibold"> +{more} more</span>}
                      </span>
                      <span className="opacity-80 whitespace-nowrap">
                        {relativeTime(latest.created_at, now)}
                        {who ? ` · ${who}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length > COLLAPSED && (
            <div className="px-4 pb-2.5 -mt-1">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                className="min-h-[36px] text-xs font-semibold underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] rounded"
              >
                {expanded ? "Show fewer" : `Show all ${rows.length}`}
              </button>
            </div>
          )}
        </div>
    </div>
  );
}
