// src/app/api/cutting/block-requests/[id]/accept/route.ts — br-01
//   POST /v2/api/cutting/block-requests/[id]/accept
// Cross Cutter accepts a pending request: a new cc_assignments row is placed "next up"
// (nextUpIndex — after work being cut and after earlier accepted requests), and the request
// flips to accepted with the responder from X-User-*. Gated by /v2/api/cutting →
// manufacturing.cutting edit; deliberately NOT manufacturing.cutting.manage (Steve's decision).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { assignmentLabel, nextUpIndex } from "@/lib/cutting/blockRequests";

async function rewriteOrder(DB: any, order: string[]) {
  // Same 90-statement chunking as manage/cc-assignments/reorder.
  for (let i = 0; i < order.length; i += 90) {
    const chunk = order.slice(i, i + 90);
    await DB.batch(
      chunk.map((id, idx) => DB.prepare(`UPDATE cc_assignments SET sort_order = ? WHERE id = ?`).bind(i + idx, id))
    );
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const { DB } = await getEnv();
  try {
    const userId = request.headers.get("X-User-Id") || "";
    const userName = request.headers.get("X-User-Name") || "";
    if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    const { id } = params;

    // 1. Re-read the request.
    const req = await DB.prepare(
      `SELECT id, line, request_type, qty, size_text, invoice_number, status FROM cc_block_requests WHERE id = ? LIMIT 1`
    ).bind(id).first<{
      id: string; line: string; request_type: string; qty: number;
      size_text: string | null; invoice_number: string | null; status: string;
    }>();
    if (!req) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
    if (req.status !== "pending") {
      return NextResponse.json({ ok: false, error: "not_pending", status: req.status }, { status: 409 });
    }

    // 2. Active Cross Cutter queue, in board order.
    const q = await DB.prepare(
      `SELECT a.id, a.status, (r2.id IS NOT NULL) AS from_request
       FROM cc_assignments a
       LEFT JOIN cc_block_requests r2 ON r2.assignment_id = a.id
       WHERE a.status != 'complete'
       ORDER BY a.sort_order ASC, a.created_at ASC`
    ).all<{ id: string; status: string; from_request: number }>();
    // De-dupe defensively (the LEFT JOIN could repeat an assignment if two requests ever pointed at it).
    const seen = new Set<string>();
    const active = (q.results || [])
      .filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true)))
      .map((a) => ({ id: a.id, status: a.status, fromRequest: !!a.from_request }));

    // 3. Where the new assignment goes.
    const idx = nextUpIndex(active);
    const assignmentId = crypto.randomUUID();
    const label = assignmentLabel(req);
    const now = new Date().toISOString().replace("T", " ").slice(0, 19);

    // 4/5. Race guard. D1 runs one batch as one transaction, so the INSERT and the conditional
    // status flip below commit together. Both are conditioned on the request still being
    // 'pending': if another tablet accepted (or the requester cancelled) between step 1 and
    // here, the INSERT adds nothing and the UPDATE changes 0 rows. We check meta.changes on
    // the UPDATE; on 0 we delete the assignment id (a no-op unless the guard was bypassed) and
    // return 409 not_pending. sort_order is only rewritten after the flip succeeded, so a lost
    // race never disturbs the queue order.
    const results = await DB.batch([
      DB.prepare(
        `INSERT INTO cc_assignments
           (id, label, size_text, target_chunks, qty_done, status, sort_order, created_by, created_at)
         SELECT ?, ?, ?, ?, 0, 'open', ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM cc_block_requests WHERE id = ? AND status = 'pending')`
      ).bind(assignmentId, label, req.size_text, req.qty, idx, userName, now, id),
      DB.prepare(
        `UPDATE cc_block_requests
            SET status = 'accepted', responded_by_id = ?, responded_by_name = ?, responded_at = ?, assignment_id = ?
          WHERE id = ? AND status = 'pending'`
      ).bind(userId, userName, now, assignmentId, id),
    ]);
    const changed = (results[1] as any)?.meta?.changes ?? 0;
    if (!changed) {
      await DB.prepare(`DELETE FROM cc_assignments WHERE id = ?`).bind(assignmentId).run();
      const cur = await DB.prepare(`SELECT status FROM cc_block_requests WHERE id = ?`).bind(id).first<{ status: string }>();
      return NextResponse.json({ ok: false, error: "not_pending", status: cur?.status ?? null }, { status: 409 });
    }

    // Rewrite sort_order 0..n for the whole active list with the new row at idx.
    const order = active.map((a) => a.id);
    order.splice(idx, 0, assignmentId);
    await rewriteOrder(DB, order);

    await logActivity(
      DB,
      "block_request.accept",
      "cc_block_request",
      id,
      `${userName} accepted ${req.line} block request — "${label}" queued at position ${idx + 1}`,
      { assignment_id: assignmentId, label, qty: req.qty, position: idx },
      userId
    );

    return NextResponse.json({ ok: true, assignment_id: assignmentId });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
