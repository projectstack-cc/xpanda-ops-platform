// src/app/api/qb/pending/route.ts  →  GET /v2/api/qb/pending?status=open
// qb-02: QuickBooks review queue list (session-gated: /v2/api/qb → `jobs` view). Newest first,
// with live floorState for rows tied to a job.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { floorState } from "@/lib/qb/jobState";
import { listPendingRows, publicRow } from "@/lib/qb/review";

const STATUSES = ["open", "applied", "dismissed", "resolved_manual", "all"];

export async function GET(request: NextRequest) {
  try {
    const { DB } = await getEnv();
    const status = request.nextUrl.searchParams.get("status") || "open";
    if (!STATUSES.includes(status)) {
      return NextResponse.json({ ok: false, error: "Invalid status." }, { status: 400 });
    }
    const rows = await listPendingRows(DB, status); // home-02: query moved to lib/qb/review.ts
    const items = [];
    for (const row of rows) {
      const pub = publicRow(row);
      let customer = pub.proposed?.customer ?? "";
      if (!customer && row.job_id) {
        const j = await DB.prepare(`SELECT customer FROM jobs WHERE id = ?`).bind(row.job_id).first<{ customer: string }>();
        customer = j?.customer ?? "";
      }
      const floor = row.job_id ? await floorState(DB, row.job_id) : null;
      const { proposed: _omit, ...rest } = pub;
      items.push({ ...rest, customer, floorState: floor });
    }
    return NextResponse.json({ ok: true, items });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
