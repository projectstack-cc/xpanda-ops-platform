// src/app/api/cutting/block-deductions/route.ts  →  /v2/api/cutting/block-deductions (inv-02)
// Gated by the `/v2/api/cutting` → manufacturing.cutting row (GET view, POST edit).
//
// POST { board: "cc"|"main"|"blue", block_type, block_no, confirm? } — deduct one block.
//   400 invalid_board / invalid_block_id / unknown_block_type. The ID is matched against the molding
//   log (lib/blockInventory.ts); anything but `matched` without confirm:true → 409 deduct_verify
//   { status, block_no, block_type, matched_block_type, used_at, used_by } and nothing is saved.
//   On cc, the caller's open Cross Cutter run (re-checked inside the batch) links the deduction to
//   that assignment and adds 1 to its qty_done in the same batch. main / blue change nothing else.
//   A `matched` save is gated on the block still being unused, so two tablets can't both match it.
// GET — the caller's deductions today (ET), the active block types, the caller's open cc run.
//   ?from=YYYY-MM-DD&to=YYYY-MM-DD (cutting managers) — everyone's deductions in that ET range.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { normalizeBlockId } from "@/lib/cutting/blockIds";
import { activeBlockTypes, canManageCutting, canUndo, isDeductBoard, matchBlock, type MatchResult } from "@/lib/blockInventory";
import { etDateKey } from "@/lib/etDateTime";
import { addDaysYmd, validRange } from "@/lib/reports/range";

const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);

interface DeductionRow {
  id: string;
  block_no: string;
  block_type: string;
  molding_block_id: string | null;
  matched_block_type: string | null;
  match_status: string;
  board: string;
  assignment_id: string | null;
  operator_id: string;
  operator_name: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by_name: string | null;
}

async function openCcRun(DB: any, operatorId: string) {
  return DB.prepare(
    `SELECT cs.id AS session_id, cs.ref_id AS assignment_id, a.label
       FROM chunk_sessions cs
       LEFT JOIN cc_assignments a ON a.id = cs.ref_id
      WHERE cs.operator_id = ? AND cs.board = 'cc' AND cs.status = 'open'
      LIMIT 1`
  ).bind(operatorId).first() as Promise<{ session_id: string; assignment_id: string; label: string | null } | null>;
}

function verifyBody(blockNo: string, blockType: string, m: MatchResult) {
  return {
    ok: false,
    error: "deduct_verify",
    status: m.status,
    block_no: blockNo,
    block_type: blockType,
    matched_block_type: m.found?.block_type ?? null,
    used_at: m.use?.created_at ?? null,
    used_by: m.use?.operator_name ?? null,
  };
}

export async function GET(request: NextRequest) {
  const { DB } = await getEnv();
  const userId = request.headers.get("X-User-Id") || "";
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const isManager = canManageCutting(request.headers);
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");

  try {
    let rows: DeductionRow[];
    if (from || to) {
      if (!isManager) return NextResponse.json({ ok: false, error: "manage_required" }, { status: 403 });
      const v = validRange(from ?? "", to ?? "");
      if (!v.ok) return NextResponse.json({ ok: false, error: v.error, detail: `from=${from} to=${to}` }, { status: 400 });
      // UTC window wide enough for every ET day in range; the exact ET cut is below.
      const res = await DB.prepare(
        `SELECT * FROM block_deductions WHERE created_at >= ? AND created_at < ? ORDER BY created_at DESC`
      ).bind(addDaysYmd(from!, -1), addDaysYmd(to!, 2)).all<DeductionRow>();
      rows = (res.results ?? []).filter((r) => {
        const d = etDateKey(r.created_at);
        return !!d && d >= from! && d <= to!;
      });
    } else {
      const today = etDateKey(new Date().toISOString());
      const since = new Date(Date.now() - 36 * 3_600_000).toISOString().replace("T", " ").slice(0, 19);
      const res = await DB.prepare(
        `SELECT * FROM block_deductions WHERE operator_id = ? AND created_at >= ? ORDER BY created_at DESC`
      ).bind(userId, since).all<DeductionRow>();
      rows = (res.results ?? []).filter((r) => etDateKey(r.created_at) === today);
    }

    const run = await openCcRun(DB, userId);
    const nowMs = Date.now();
    return NextResponse.json({
      ok: true,
      can_manage: isManager,
      block_types: await activeBlockTypes(DB),
      open_run: run ? { assignment_id: run.assignment_id, label: run.label } : null,
      deductions: rows.map(({ operator_id, ...r }) => ({
        ...r,
        can_undo: canUndo({ operator_id, created_at: r.created_at, voided_at: r.voided_at }, { id: userId, isManager }, nowMs),
      })),
    });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const { DB } = await getEnv();
  const operatorId = request.headers.get("X-User-Id") || "";
  const operatorName = request.headers.get("X-User-Name") || "";
  if (!operatorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const board = body?.board;
  if (!isDeductBoard(board)) {
    return NextResponse.json({ ok: false, error: "invalid_board", detail: String(board) }, { status: 400 });
  }
  const blockNo = normalizeBlockId(typeof body?.block_no === "string" ? body.block_no : "");
  if (!blockNo) {
    return NextResponse.json({ ok: false, error: "invalid_block_id", detail: String(body?.block_no ?? "") }, { status: 400 });
  }
  const blockType = typeof body?.block_type === "string" ? body.block_type.trim() : "";
  const confirm = body?.confirm === true;

  try {
    const types = await activeBlockTypes(DB);
    if (!blockType || !types.includes(blockType)) {
      return NextResponse.json({ ok: false, error: "unknown_block_type", detail: blockType }, { status: 400 });
    }

    const m = await matchBlock(DB, blockNo, blockType);
    if (m.status !== "matched" && !confirm) {
      return NextResponse.json(verifyBody(blockNo, blockType, m), { status: 409 });
    }

    const run = board === "cc" ? await openCcRun(DB, operatorId) : null;
    const id = crypto.randomUUID();
    const ts = now();

    // The assignment comes from the run only if that run is still open when the batch runs.
    const gates: string[] = ["1"];
    const gateBinds: unknown[] = [];
    if (m.status === "matched") {
      gates.push(`NOT EXISTS (SELECT 1 FROM block_deductions WHERE molding_block_id = ? AND voided_at IS NULL)`);
      gateBinds.push(m.found!.id);
    }
    const stmts = [
      DB.prepare(
        `INSERT INTO block_deductions
           (id, block_no, block_type, molding_block_id, matched_block_type, match_status, board,
            assignment_id, operator_id, operator_name, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?,
                (SELECT ref_id FROM chunk_sessions WHERE id = ? AND status = 'open'),
                ?, ?, ?
          WHERE ${gates.join(" AND ")}`
      ).bind(
        id, blockNo, blockType, m.found?.id ?? null,
        m.status === "type_mismatch" ? m.found?.block_type ?? null : null,
        m.status, board, run?.session_id ?? "", operatorId, operatorName || null, ts,
        ...gateBinds
      ),
    ];
    if (board === "cc") {
      stmts.push(
        DB.prepare(
          `UPDATE cc_assignments SET qty_done = qty_done + 1
            WHERE id = (SELECT assignment_id FROM block_deductions WHERE id = ?)`
        ).bind(id)
      );
    }
    const results = await DB.batch(stmts);
    if (!results[0].meta.changes) {
      // Someone else deducted this block a moment ago — ask again with the fresh match.
      const again = await matchBlock(DB, blockNo, blockType);
      return NextResponse.json(verifyBody(blockNo, blockType, again), { status: 409 });
    }

    const row = await DB.prepare(`SELECT * FROM block_deductions WHERE id = ?`).bind(id).first<DeductionRow>();
    const assignment = row?.assignment_id
      ? await DB.prepare(`SELECT id, label, qty_done, target_chunks FROM cc_assignments WHERE id = ?`)
          .bind(row.assignment_id).first<{ id: string; label: string; qty_done: number; target_chunks: number }>()
      : null;

    await logActivity(
      DB, "create", "block_deduction", id,
      `${operatorName || operatorId} deducted block ${blockNo} (${blockType}) on ${board}` +
        (m.status !== "matched" ? ` — confirmed ${m.status}` : "") +
        (assignment ? ` → ${assignment.label}` : ""),
      {
        block_no: blockNo, block_type: blockType, board, match_status: m.status,
        molding_block_id: m.found?.id ?? null, matched_block_type: m.found?.block_type ?? null,
        assignment_id: row?.assignment_id ?? null, qty_done: assignment?.qty_done ?? null,
      },
      operatorId
    );

    const { operator_id: _op, ...out } = row ?? ({} as DeductionRow);
    return NextResponse.json(
      { ok: true, deduction: { ...out, can_undo: true }, assignment },
      { status: 201 }
    );
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
