// src/app/api/orders/desk/route.ts  →  GET /v2/api/orders/desk?basis=entered|ship&from=YYYY-MM-DD&to=YYYY-MM-DD
// ord-dash-01: data for the Orders intake desk (UI is ord-dash-02). from/to are ET dates for the
// recent-intake list (default = the current ET week). KPIs use the current ET week regardless of
// from/to. Fetch only — lib/orders/desk.ts (buildDesk) does the exact ET cut, the attention rules
// and ordering. jobs.created_at has two UTC shapes (ISO "…T…Z" and "YYYY-MM-DD HH:MM:SS"); both start
// with the UTC date, so the SQL windows on substr(created_at,1,10) ± 1 day and buildDesk cuts by
// etDateKey. Read-only — no logActivity. Gated on `orders` by middleware (existing /v2/api/orders row).
// ord-dash-05: `basis=ship` windows `recent` on jobs.ship_date (all statuses, archived too; ship asc);
// default `entered` is the ord-dash-01 behaviour unchanged. KPIs and attention ignore basis and range.
// Attention also gets `schedule_changed` from unacked job_load_times changes on the scope jobs.
// ord-dash-06: unmatched schedule rows → `to_enter` (grouped by invoice, not in attention[]) plus
// `sheet_synced_at` = MAX(schedule_rows.last_seen_at). The schedule sync itself is untouched.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { etNowWallClock } from "@/lib/etDateTime";
import {
  ATTENTION_STATUSES, addDaysEt, buildDesk, etWeekRange, validDeskRange,
  type DeskJobRow, type DeskLineRow, type DeskLoadChangeRow, type DeskScheduleRow, type DeskScopeJobRow,
} from "@/lib/orders/desk";
import type { DeskBasis, DeskResponse } from "@/types/ordersDesk";

const CHUNK = 90;

const RECENT_SQL = `SELECT j.id, j.invoice_number, j.customer, j.ship_date, j.status, j.source, j.total_bdft, j.load_count,
       j.created_at, j.archived_at,
       (SELECT COUNT(*) FROM job_line_items li WHERE li.job_id = j.id) AS line_count
  FROM jobs j
 WHERE substr(j.created_at, 1, 10) BETWEEN ? AND ?`;

// ord-dash-05: same columns, windowed on ship_date (YYYY-MM-DD; buildDesk re-cuts exactly).
const SHIP_SQL = `SELECT j.id, j.invoice_number, j.customer, j.ship_date, j.status, j.source, j.total_bdft, j.load_count,
       j.created_at, j.archived_at,
       (SELECT COUNT(*) FROM job_line_items li WHERE li.job_id = j.id) AS line_count
  FROM jobs j
 WHERE trim(j.ship_date) BETWEEN ? AND ?`;

const BASES: readonly DeskBasis[] = ["entered", "ship"];

export async function GET(request: NextRequest) {
  const today = etNowWallClock().date;
  const week = etWeekRange(today);
  const sp = request.nextUrl.searchParams;
  const from = (sp.get("from") ?? "").trim() || week.from;
  const to = (sp.get("to") ?? "").trim() || week.to;
  const v = validDeskRange(from, to);
  if (!v.ok) {
    return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
  }
  const rawBasis = (sp.get("basis") ?? "").trim();
  const basis = (rawBasis || "entered") as DeskBasis;
  if (!BASES.includes(basis)) {
    return NextResponse.json(
      { ok: false, error: "basis must be entered or ship.", detail: `basis=${rawBasis}` },
      { status: 400 }
    );
  }

  try {
    const { DB } = await getEnv();

    // 1. Recent superset: entered → ± 1 UTC day around the ET range; ship → the ship_date range.
    const recent = basis === "ship"
      ? await DB.prepare(SHIP_SQL).bind(from, to).all<DeskJobRow>()
      : await DB.prepare(RECENT_SQL).bind(addDaysEt(from, -1), addDaysEt(to, 1)).all<DeskJobRow>();
    const recentJobs = recent.results ?? [];

    // 2. KPI week superset — reuse (1) when it is an entered range that already covers the week.
    let weekJobs = recentJobs;
    if (basis === "ship" || !(from <= week.from && to >= week.to)) {
      const wk = await DB.prepare(RECENT_SQL)
        .bind(addDaysEt(week.from, -1), addDaysEt(week.to, 1))
        .all<DeskJobRow>();
      weekJobs = wk.results ?? [];
    }

    // 3. Attention candidates (buildDesk re-applies inAttentionScope).
    const scope = await DB.prepare(
      `SELECT id, invoice_number, customer, ship_date, status, archived_at, method, ship_to_company,
              ship_to_verified, processes
         FROM jobs
        WHERE archived_at IS NULL
          AND status IN (${ATTENTION_STATUSES.map(() => "?").join(", ")})
          AND (ship_date IS NULL OR trim(ship_date) = '' OR ship_date >= ?)`
    ).bind(...ATTENTION_STATUSES, today).all<DeskScopeJobRow>();
    const scopeJobs = scope.results ?? [];

    // 4. Their line items, ≤ 90 binds per statement.
    const lines: DeskLineRow[] = [];
    const ids = scopeJobs.map((j) => j.id);
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      const res = await DB.prepare(
        `SELECT job_id, part_number, description, dimensions, sort_order
           FROM job_line_items
          WHERE job_id IN (${part.map(() => "?").join(", ")})
          ORDER BY job_id, sort_order`
      ).bind(...part).all<DeskLineRow>();
      lines.push(...(res.results ?? []));
    }

    // 4b. ord-dash-05: open (unacked) load-time changes for the same jobs, ≤ 90 binds per statement.
    const loadChanges: DeskLoadChangeRow[] = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      const res = await DB.prepare(
        `SELECT job_id, load_number, prev_display, display, changed_at
           FROM job_load_times
          WHERE changed_at IS NOT NULL AND change_acked_at IS NULL
            AND job_id IN (${part.map(() => "?").join(", ")})`
      ).bind(...part).all<DeskLoadChangeRow>();
      loadChanges.push(...(res.results ?? []));
    }

    // 5. Schedule gaps: unmatched rows from yesterday on with no job (archived or not) for the invoice.
    //    ord-dash-06: plus the queue columns.
    const sched = await DB.prepare(
      `SELECT s.invoice_number, s.ship_date, s.customer, s.sheet_status, s.match_job_id,
              s.load_count, s.carrier, s.delivery_time, s.total_bdft, s.location, s.created_at, s.sort_order
         FROM schedule_rows s
         LEFT JOIN jobs j ON trim(j.invoice_number) = trim(s.invoice_number)
        WHERE s.match_job_id IS NULL AND s.ship_date >= ? AND j.id IS NULL`
    ).bind(addDaysEt(today, -1)).all<DeskScheduleRow>();

    // 6. ord-dash-06: sheet freshness — the poll stamps last_seen_at on every row it sees.
    const synced = await DB.prepare(`SELECT MAX(last_seen_at) AS synced FROM schedule_rows`).first<{ synced: string | null }>();

    const desk = buildDesk(
      { from, to, basis, recentJobs, weekJobs, scopeJobs, lines, schedule: sched.results ?? [], loadChanges },
      today
    );
    const body: DeskResponse = { ok: true, today, range: { from, to, basis }, ...desk, sheet_synced_at: synced?.synced ?? null };
    return NextResponse.json(body);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
