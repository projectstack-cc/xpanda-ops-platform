// src/app/api/change-alerts/ack/route.ts  →  POST /v2/api/change-alerts/ack
// chg-01: body { job_id, team: "production"|"logistics", kind: "lines"|"bol" }. Sets ack_<team>_at/by on
// EVERY open row for that job + team + kind and returns { ok, count }. One team never clears the
// other's columns. `bol` is logistics-only ("Reprinted & verified"): production + bol → 400.
// Permissions (admins pass): production/lines → `jobs` edit; logistics/lines → `logistics.dashboard`
// edit; logistics/bol → `logistics.bol` edit. Middleware only requires edit on one of `jobs`,
// `logistics.dashboard` or `logistics.bol` (chg-03), so this handler check is the real gate.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { canAck, parseTeam } from "@/lib/changeAlertsApi";

export async function POST(request: NextRequest) {
  const actorId = request.headers.get("X-User-Id") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: any;
  try { body = await request.json(); }
  catch { return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 }); }

  const jobId = String(body?.job_id ?? "").trim();
  const team = parseTeam(body?.team ?? null);
  const kind = body?.kind === "lines" || body?.kind === "bol" ? (body.kind as "lines" | "bol") : null;
  if (!jobId || !team || !kind) {
    return NextResponse.json(
      { ok: false, error: "job_id, team (production|logistics) and kind (lines|bol) are required." },
      { status: 400 }
    );
  }
  if (team === "production" && kind === "bol") {
    return NextResponse.json(
      { ok: false, error: "BOL changes are acknowledged by logistics only.", detail: "team=production kind=bol" },
      { status: 400 }
    );
  }
  if (!canAck(request, team, kind)) {
    return NextResponse.json({ ok: false, error: "You don't have permission to acknowledge these changes." }, { status: 403 });
  }

  const { DB } = await getEnv();
  try {
    const job = await DB.prepare("SELECT invoice_number FROM jobs WHERE id = ?").bind(jobId).first<{ invoice_number: string | null }>();
    if (!job) return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });

    const col = team === "production" ? "ack_production" : "ack_logistics";
    const r = await DB.prepare(
      `UPDATE order_change_alerts SET ${col}_at = ?, ${col}_by = ?
        WHERE job_id = ? AND kind = ? AND ${col}_at IS NULL`
    ).bind(new Date().toISOString(), actorId, jobId, kind).run();
    const count = Number((r.meta as any)?.changes ?? 0);

    if (count > 0) {
      const what = kind === "bol" ? "BOL change(s)" : "line change(s)";
      await logActivity(
        DB, "acknowledge", "job", jobId,
        `Acknowledged ${count} ${what} — INV ${job.invoice_number || "?"} (${team})`,
        { team, kind, count, via: "change-alerts" },
        actorId,
      );
    }
    return NextResponse.json({ ok: true, count });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Couldn't acknowledge the changes.", detail: String(e?.message || e) }, { status: 500 });
  }
}
