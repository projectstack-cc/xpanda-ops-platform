// src/app/api/cutting/cc-assignments/route.ts  →  GET /v2/api/cutting/cc-assignments
// Active Cross Cutter assignment queue for the standalone /v2/cutting/crosscutter board.
// Fully decoupled from jobs — no job_id, no jobs.status writes.
// cc-blocks-01: also returns size_text and block_ids (the IDs already recorded on each open
// assignment, so the Stop/Complete modals can warn about a duplicate before submitting).
// br-01: also returns request { line, requested_by_name, needed_by } | null (from cc_block_requests).
// cc-tally-01: also returns run_tally — the open cc run's advisory tally (0 when nobody is running).
// inv-02: also returns deducted — block deductions (not undone) linked to the assignment.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";

export async function GET(request: NextRequest) {
  const { DB } = await getEnv();
  try {
    const canManage = request.headers.get("X-User-Can-Manage-Cutting") === "1";

    const rows = await DB.prepare(
      `SELECT a.id, a.label, a.size_text, a.target_chunks, a.qty_done, a.status, a.sort_order,
              cs.operator_name AS busy_by,
              cs.tally AS run_tally,
              (SELECT r.line || '|' || r.requested_by_name || '|' || r.needed_by FROM cc_block_requests r WHERE r.assignment_id = a.id LIMIT 1) AS request_csv,
              (SELECT GROUP_CONCAT(b.block_id, ',') FROM cc_block_ids b WHERE b.assignment_id = a.id) AS block_ids_csv,
              (SELECT COUNT(*) FROM block_deductions d WHERE d.assignment_id = a.id AND d.voided_at IS NULL) AS deducted
       FROM cc_assignments a
       LEFT JOIN chunk_sessions cs
         ON cs.board = 'cc' AND cs.ref_id = a.id AND cs.status = 'open'
       WHERE a.status != 'complete'
       ORDER BY a.sort_order ASC, a.created_at ASC`
    ).all<{
      id: string;
      label: string;
      size_text: string | null;
      target_chunks: number;
      qty_done: number;
      status: string;
      sort_order: number;
      busy_by: string | null;
      run_tally: number | null;
      deducted: number | null;
      block_ids_csv: string | null;
      request_csv: string | null;
    }>();

    return NextResponse.json({
      ok: true,
      can_manage: canManage,
      assignments: (rows.results || []).map(({ block_ids_csv, request_csv, ...a }) => {
        // br-01: who asked for it (null when the assignment didn't come from a block request).
        let req: { line: string; requested_by_name: string; needed_by: string } | null = null;
        if (request_csv) {
          const [line, ...rest] = request_csv.split("|");
          const needed_by = rest.pop() || "";
          req = { line, requested_by_name: rest.join("|"), needed_by };
        }
        return {
          ...a,
          run_tally: a.run_tally ?? 0,
          deducted: Number(a.deducted ?? 0),
          block_ids: block_ids_csv ? block_ids_csv.split(",") : [],
          request: req,
        };
      }),
    });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
