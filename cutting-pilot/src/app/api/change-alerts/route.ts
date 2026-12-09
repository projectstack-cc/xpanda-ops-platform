// src/app/api/change-alerts/route.ts  →  GET /v2/api/change-alerts?team=production|logistics
// chg-01: open change warnings for on-schedule orders, grouped per job, newest first. Feeds the Job
// Board banner (chg-02, team=production) and the logistics banner (chg-03, team=logistics).
//   production → `lines` rows not yet acked by production
//   logistics  → `lines` + `bol` rows not yet acked by logistics
// Shipped / archived orders drop out (the on-schedule filter is on the live job row). detail_json is
// left out here — GET /v2/api/change-alerts/:jobId returns it.
// Gate: middleware PATTERN_PERMISSION_MAP (`jobs` or `logistics.dashboard`), re-checked here.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { ALERT_COLUMNS, ON_SCHEDULE_SQL, canReadAlerts, openFilterSql, parseTeam, publicAlert, type AlertRow } from "@/lib/changeAlertsApi";

export async function GET(request: NextRequest) {
  if (!canReadAlerts(request)) {
    return NextResponse.json({ ok: false, error: "You don't have permission to view change warnings." }, { status: 403 });
  }
  const team = parseTeam(request.nextUrl.searchParams.get("team"));
  if (!team) {
    return NextResponse.json({ ok: false, error: "team must be production or logistics." }, { status: 400 });
  }
  const { DB } = await getEnv();
  try {
    const { results } = await DB.prepare(
      `SELECT ${ALERT_COLUMNS}, j.invoice_number, j.customer, j.ship_date
         FROM order_change_alerts a
         JOIN jobs j ON j.id = a.job_id
         LEFT JOIN users u ON u.id = a.created_by
        WHERE ${ON_SCHEDULE_SQL} AND ${openFilterSql(team)}
        ORDER BY a.created_at DESC`
    ).all<AlertRow & { invoice_number: string | null; customer: string | null; ship_date: string | null }>();

    const byJob = new Map<string, {
      job_id: string; invoice_number: string | null; customer: string | null; ship_date: string | null;
      latest_at: string; lines: ReturnType<typeof publicAlert>[]; bol: ReturnType<typeof publicAlert>[];
    }>();
    for (const r of results ?? []) {
      let g = byJob.get(r.job_id);
      if (!g) {
        g = { job_id: r.job_id, invoice_number: r.invoice_number, customer: r.customer, ship_date: r.ship_date, latest_at: r.created_at, lines: [], bol: [] };
        byJob.set(r.job_id, g);
      }
      (r.kind === "bol" ? g.bol : g.lines).push(publicAlert(r));
    }
    // Rows arrive newest first, so insertion order is already latest_at DESC.
    return NextResponse.json({ ok: true, jobs: Array.from(byJob.values()) });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Couldn't load change warnings.", detail: String(e?.message || e) }, { status: 500 });
  }
}
