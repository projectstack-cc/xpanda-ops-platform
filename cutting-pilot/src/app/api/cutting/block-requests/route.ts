// src/app/api/cutting/block-requests/route.ts — br-01
//   GET  /v2/api/cutting/block-requests?scope=pending            — Cross Cutter popup: all pending, oldest first
//   GET  /v2/api/cutting/block-requests?scope=line&line=Main%20Line — line board: live + last 12 h finished, newest first
//   POST /v2/api/cutting/block-requests                           — create a request (status pending)
// Gated by the existing middleware row /v2/api/cutting → manufacturing.cutting (GET→view, POST→edit).
// Requester identity comes only from the middleware X-User-* headers, never from the body.
// display_status is always derived from the LIVE cc_assignments row (never copied into the request).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { BR_LINES, displayStatus, validateCreate } from "@/lib/cutting/blockRequests";

interface BrRow {
  id: string;
  line: string;
  request_type: string;
  qty: number;
  size_text: string | null;
  job_id: string | null;
  invoice_number: string | null;
  needed_by: string;
  note: string | null;
  status: string;
  requested_by_id: string;
  requested_by_name: string;
  requested_at: string;
  responded_by_id: string | null;
  responded_by_name: string | null;
  responded_at: string | null;
  decline_reason: string | null;
  assignment_id: string | null;
  a_exists: number;
  a_status: string | null;
  a_completed_at: string | null;
}

const SELECT = `SELECT r.*, (a.id IS NOT NULL) AS a_exists, a.status AS a_status, a.completed_at AS a_completed_at
  FROM cc_block_requests r
  LEFT JOIN cc_assignments a ON a.id = r.assignment_id`;

export async function GET(request: NextRequest) {
  const { DB } = await getEnv();
  try {
    const userId = request.headers.get("X-User-Id") || "";
    const canManage = request.headers.get("X-User-Can-Manage-Cutting") === "1";
    const sp = request.nextUrl.searchParams;
    const scope = sp.get("scope");

    let rows: BrRow[];
    if (scope === "pending") {
      const res = await DB.prepare(`${SELECT} WHERE r.status = 'pending' ORDER BY r.requested_at ASC`).all<BrRow>();
      rows = res.results || [];
    } else if (scope === "line") {
      const line = sp.get("line") || "";
      if (!(BR_LINES as readonly string[]).includes(line)) {
        return NextResponse.json({ ok: false, error: "line must be Main Line or Blue Line." }, { status: 400 });
      }
      // Live: pending, or accepted with an assignment still not complete.
      // Finished (declined / cancelled / removed / assignment complete): shown for 12 h after
      // assignment completed_at, else responded_at, else requested_at.
      const res = await DB.prepare(
        `${SELECT}
         WHERE r.line = ?
           AND (
             r.status = 'pending'
             OR (r.status = 'accepted' AND a.id IS NOT NULL AND a.status != 'complete')
             OR COALESCE(CASE WHEN a.status = 'complete' THEN a.completed_at END, r.responded_at, r.requested_at)
                  >= datetime('now', '-12 hours')
           )
         ORDER BY r.requested_at DESC`
      ).bind(line).all<BrRow>();
      rows = res.results || [];
    } else {
      return NextResponse.json({ ok: false, error: "scope must be pending or line." }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      requests: rows.map(({ a_exists, a_status, a_completed_at, ...r }) => ({
        ...r,
        display_status: displayStatus(r.status, a_exists ? { status: a_status || "" } : null),
        can_cancel: r.status === "pending" && (r.requested_by_id === userId || canManage),
      })),
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { DB } = await getEnv();
  try {
    const userId = request.headers.get("X-User-Id") || "";
    const userName = request.headers.get("X-User-Name") || "";
    if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
    }
    const v = validateCreate(body);
    if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
    const r = v.value;

    // Snapshot the job's invoice number at request time.
    let invoiceNumber: string | null = null;
    if (r.job_id) {
      const job = await DB.prepare(`SELECT invoice_number FROM jobs WHERE id = ? LIMIT 1`)
        .bind(r.job_id)
        .first<{ invoice_number: string | null }>();
      if (!job) return NextResponse.json({ ok: false, error: "Job not found." }, { status: 400 });
      invoiceNumber = job.invoice_number ? String(job.invoice_number) : null;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString().replace("T", " ").slice(0, 19);
    await DB.prepare(
      `INSERT INTO cc_block_requests
         (id, line, request_type, qty, size_text, job_id, invoice_number, needed_by, note,
          status, requested_by_id, requested_by_name, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
    ).bind(id, r.line, r.request_type, r.qty, r.size_text, r.job_id, invoiceNumber, r.needed_by, r.note, userId, userName, now).run();

    await logActivity(
      DB,
      "block_request.create",
      "cc_block_request",
      id,
      `${userName} requested ${r.qty} ${r.request_type === "trimmed" ? "trimmed blocks" : "chunks"} for ${r.line}${invoiceNumber ? ` (INV ${invoiceNumber})` : ""}`,
      { ...r, invoice_number: invoiceNumber },
      userId
    );

    return NextResponse.json({ ok: true, id });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
