// src/app/api/delivery-reports/[id]/ack/route.ts  ->  POST /v2/api/delivery-reports/:id/ack — trk-03
// Acknowledges a refused / partial / damaged delivery report: sets ack_at / ack_by (the session's user id) so it
// leaves the "Delivery problem" chip and the manager home. Requires logistics.dashboard EDIT (middleware gates the
// POST; re-checked here like the other dashboard writes). Idempotent: an already-acknowledged report → ok, count 0.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { canEditDashboard } from "@/lib/logistics/dashboardPerms";
import { deliveryOutcomeLabel } from "@/lib/logistics/driverTrack";

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const actorId = request.headers.get("X-User-Id") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  if (!canEditDashboard(request)) {
    return NextResponse.json({ ok: false, error: "You don't have permission to acknowledge delivery problems." }, { status: 403 });
  }
  const { DB } = await getEnv();
  try {
    const rep = await DB.prepare(
      `SELECT dr.id, dr.job_id, dr.load_number, dr.accepted, dr.damages, dr.ack_at, j.invoice_number, s.id AS shipment_id
         FROM delivery_reports dr
         LEFT JOIN jobs j ON j.id = dr.job_id
         LEFT JOIN shipments s ON s.id = (SELECT id FROM shipments WHERE job_id = dr.job_id ORDER BY created_at DESC LIMIT 1)
        WHERE dr.id = ?`
    ).bind(id).first<any>();
    if (!rep) return NextResponse.json({ ok: false, error: "Delivery report not found." }, { status: 404 });

    const now = new Date().toISOString();
    const r = await DB.prepare("UPDATE delivery_reports SET ack_at = ?, ack_by = ? WHERE id = ? AND ack_at IS NULL").bind(now, actorId, id).run();
    const count = Number((r.meta as any)?.changes ?? 0);
    if (count > 0) {
      await logActivity(
        DB, "delivery_issue_acknowledged", rep.shipment_id ? "shipment" : "delivery_report", rep.shipment_id || id,
        `Acknowledged delivery problem — INV ${rep.invoice_number || "?"}${rep.load_number != null ? ` load ${rep.load_number}` : ""} (${deliveryOutcomeLabel(rep)})`,
        { delivery_report_id: id, job_id: rep.job_id, load_number: rep.load_number },
        actorId,
      );
    }
    return NextResponse.json({ ok: true, count });
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Couldn't acknowledge the delivery problem.", detail: String((e as Error)?.message || e) }, { status: 500 });
  }
}
