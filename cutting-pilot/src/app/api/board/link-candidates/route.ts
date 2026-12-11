// src/app/api/board/link-candidates/route.ts  →  GET /v2/api/board/link-candidates?job_id=<id>
// lgx-link-01: the exact, server-side candidate list for the trailer-group link picker, used by both
// the Job Board and the /v2/logistics shipment panel. The board used to build it from the rows it
// already held (`boardJobs`), but /v2/logistics's week and status filters would hide valid
// candidates, and that in-memory list could undercount a group. Rules live in
// lib/board/linkCandidates.ts and only predict legacy's PUT /api/jobs checks, which stay the
// authority. Read-only; gated on `jobs` (view) by the existing /v2/api/board PERMISSION_MAP prefix.
// A static segment beside [id], like `search`.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { linkCandidates, type LinkCandidateRow } from "@/lib/board/linkCandidates";

const COLS = "id, customer, invoice_number, ship_date, trailer_group_id, archived_at";

export async function GET(request: Request) {
  const jobId = (new URL(request.url).searchParams.get("job_id") ?? "").trim();
  if (!jobId) return NextResponse.json({ ok: false, error: "job_id is required." }, { status: 400 });

  try {
    const { DB } = await getEnv();
    const self = await DB.prepare(`SELECT ${COLS} FROM jobs WHERE id = ?`).bind(jobId).first<LinkCandidateRow>();
    if (!self) return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });

    const shipDate = String(self.ship_date ?? "").trim();
    // An unset date would match every undated job ever, so that read is capped to open rows.
    const sql = shipDate
      ? `SELECT ${COLS} FROM jobs WHERE TRIM(COALESCE(ship_date,'')) = ?`
      : `SELECT ${COLS} FROM jobs WHERE TRIM(COALESCE(ship_date,'')) = ? AND archived_at IS NULL LIMIT 200`;
    const rows = await DB.prepare(sql).bind(shipDate).all<LinkCandidateRow>();

    return NextResponse.json({ ok: true, ...linkCandidates(self, rows.results ?? []) });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Couldn't load link candidates.", detail: String(e?.message || e) },
      { status: 500 },
    );
  }
}
