// src/app/api/change-alerts/[jobId]/route.ts  →  GET /v2/api/change-alerts/:jobId?team=…[&history=1]
// chg-01: one job's change warnings for the order / shipment panel, WITH detail_json parsed.
//   default    → the open rows for that team (same filter as the list; on-schedule jobs only)
//   history=1  → the last 20 rows that team already acknowledged ("Show acknowledged"), with
//                acknowledged_at / acknowledged_by_name
// Gate: middleware PATTERN_PERMISSION_MAP (`jobs` or `logistics.dashboard`), re-checked here.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import {
  ALERT_COLUMNS, ON_SCHEDULE_SQL, ackedFilterSql, canReadAlerts, openFilterSql, parseTeam, publicAlert, type AlertRow,
} from "@/lib/changeAlertsApi";

function parseDetail(v: string | null): unknown {
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ jobId: string }> }) {
  if (!canReadAlerts(request)) {
    return NextResponse.json({ ok: false, error: "You don't have permission to view change warnings." }, { status: 403 });
  }
  const { jobId } = await ctx.params;
  const team = parseTeam(request.nextUrl.searchParams.get("team"));
  if (!team) {
    return NextResponse.json({ ok: false, error: "team must be production or logistics." }, { status: 400 });
  }
  const history = request.nextUrl.searchParams.get("history") === "1";
  const { DB } = await getEnv();
  try {
    const job = await DB.prepare("SELECT id, invoice_number, customer, ship_date FROM jobs WHERE id = ?")
      .bind(jobId).first<{ id: string; invoice_number: string | null; customer: string | null; ship_date: string | null }>();
    if (!job) return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
    const jobOut = { job_id: job.id, invoice_number: job.invoice_number, customer: job.customer, ship_date: job.ship_date };

    if (history) {
      const ackAt = team === "production" ? "a.ack_production_at" : "a.ack_logistics_at";
      const ackBy = team === "production" ? "a.ack_production_by" : "a.ack_logistics_by";
      const { results } = await DB.prepare(
        `SELECT ${ALERT_COLUMNS}, a.detail_json, ${ackAt} AS acknowledged_at,
                COALESCE(NULLIF(ua.display_name, ''), ua.username) AS acknowledged_by_name
           FROM order_change_alerts a
           LEFT JOIN users u ON u.id = a.created_by
           LEFT JOIN users ua ON ua.id = ${ackBy}
          WHERE a.job_id = ? AND ${ackedFilterSql(team)}
          ORDER BY ${ackAt} DESC, a.created_at DESC
          LIMIT 20`
      ).bind(jobId).all<AlertRow & { detail_json: string | null; acknowledged_at: string; acknowledged_by_name: string | null }>();
      return NextResponse.json({
        ok: true, ...jobOut, team,
        history: (results ?? []).map((r) => ({
          ...publicAlert(r), detail: parseDetail(r.detail_json),
          acknowledged_at: r.acknowledged_at, acknowledged_by_name: r.acknowledged_by_name ?? null,
        })),
      });
    }

    const { results } = await DB.prepare(
      `SELECT ${ALERT_COLUMNS}, a.detail_json
         FROM order_change_alerts a
         JOIN jobs j ON j.id = a.job_id
         LEFT JOIN users u ON u.id = a.created_by
        WHERE a.job_id = ? AND ${ON_SCHEDULE_SQL} AND ${openFilterSql(team)}
        ORDER BY a.created_at DESC`
    ).bind(jobId).all<AlertRow & { detail_json: string | null }>();
    const rows = (results ?? []).map((r) => ({ ...publicAlert(r), detail: parseDetail(r.detail_json) }));
    return NextResponse.json({
      ok: true, ...jobOut, team,
      lines: rows.filter((r) => r.kind === "lines"),
      bol: rows.filter((r) => r.kind === "bol"),
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Couldn't load change warnings.", detail: String(e?.message || e) }, { status: 500 });
  }
}
