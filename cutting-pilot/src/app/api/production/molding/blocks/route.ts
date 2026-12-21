// src/app/api/production/molding/blocks/route.ts  →  POST /v2/api/production/molding/blocks
// Appends one block row to a Molding session. block_no/mold_time auto-compute when blank.
// inv-01: block_no is unique across every sheet for 30 days (409 block_no_taken) and restarts each ET day.
// prod-b-02: the silo must be full / in_use; lot_no is stamped server-side from the silo (any
// client lot_no is ignored). The first block from a `full` silo moves it to `in_use`.
// mold-01: transition blocks — the weight may be blank, and transition_from_lot is stamped here too.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { etClockLabel } from "@/lib/productionNumbering";
import { blockNoFreeGate, blockNoOwner, blockNoTakenBody, canonicalBlockNo, nextBlockNoFor } from "@/lib/productionBlockNo";
import {
  canMoldFrom, eventInsert, getSilo, now, siloIsGate, siloNoOrNull, siloStampGate, transitionUpdate,
} from "@/lib/productionSilos";
import {
  checkTransitionFrom, parseTransitionFlag, parseTransitionNote, parseTransitionUsable, transitionFromLot,
} from "@/lib/productionTransition";
import { changeoverRequired, checkInserts, itemsComplete, neededMoldingChecks, requiredItems } from "@/lib/productionChangeover";

function numOrNull(v: any): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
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

  const {
    session_id, block_no, block_size, silo,
    rc_pct_open, rc_speed, virgin_pct_open, virgin_speed,
    mold_time, block_weight_lbs,
  } = body ?? {};

  if (!session_id) return NextResponse.json({ ok: false, error: "session_id is required." }, { status: 400 });
  const transition = parseTransitionFlag(body.transition);
  if (transition === undefined) {
    return NextResponse.json({ ok: false, error: "invalid_param", detail: "transition" }, { status: 400 });
  }
  const usable = transition ? parseTransitionUsable(body.transition_usable) : null;
  if (usable === undefined) {
    return NextResponse.json({ ok: false, error: "invalid_param", detail: "transition_usable" }, { status: 400 });
  }
  const note = transition ? parseTransitionNote(body.transition_note) : null;
  if (note === undefined) {
    return NextResponse.json({ ok: false, error: "transition_note_invalid" }, { status: 400 });
  }
  if (!transition && (block_weight_lbs === undefined || block_weight_lbs === null || block_weight_lbs === "")) {
    return NextResponse.json({ ok: false, error: "weight_required" }, { status: 400 });
  }
  // chk-03: every block has a size (transition blocks too) — the height checklist compares with it.
  if (typeof block_size !== "string" || !block_size.trim()) {
    return NextResponse.json({ ok: false, error: "block_size_required" }, { status: 400 });
  }
  const siloNum = siloNoOrNull(silo);
  if (siloNum === null) return NextResponse.json({ ok: false, error: "silo_required" }, { status: 400 });

  try {
    const session = await DB.prepare(
      `SELECT id, status, block_type, created_at FROM production_molding_sessions WHERE id = ? AND deleted_at IS NULL`
    ).bind(session_id).first<{ id: string; status: string; block_type: string | null; created_at: string }>();
    if (!session) return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });
    if (session.status === "closed") {
      return NextResponse.json({ ok: false, error: "sheet_closed" }, { status: 409 });
    }

    if (block_size) {
      const option = await DB.prepare(
        `SELECT id FROM production_options WHERE kind = 'block_size' AND value = ? AND active = 1`
      ).bind(block_size).first<{ id: string }>();
      if (!option) return NextResponse.json({ ok: false, error: "unknown_block_size" }, { status: 400 });
    }

    let from: string | null = null;
    let fromLot: string | null = null;
    if (transition) {
      const checked = await checkTransitionFrom(DB, body.transition_from, session.block_type);
      if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
      from = checked.from;
      fromLot = await transitionFromLot(DB, session, from);
    }

    // inv-01: blank → next number for today across every sheet; a typed number must be free.
    let finalBlockNo = typeof block_no === "string" ? canonicalBlockNo(block_no) : "";
    if (!finalBlockNo) {
      finalBlockNo = await nextBlockNoFor(DB);
    } else {
      const owner = await blockNoOwner(DB, finalBlockNo);
      if (owner) return NextResponse.json(blockNoTakenBody(finalBlockNo, owner), { status: 409 });
    }

    const finalMoldTime = typeof mold_time === "string" && mold_time.trim() ? mold_time.trim() : etClockLabel();

    const current = await getSilo(DB, siloNum);
    if (!current) return NextResponse.json({ ok: false, error: "silo_required" }, { status: 400 });
    const check = canMoldFrom(current);
    if (!check.ok) return NextResponse.json({ ok: false, error: check.error, detail: current.state }, { status: 409 });

    // chk-01: block type change (first block) and / or mold height change. Checked last, so nobody
    // ticks boxes and then hits a silo error.
    const checks = await neededMoldingChecks(DB, session, typeof block_size === "string" ? block_size : null);
    if (checks.length && !itemsComplete(requiredItems(checks.map((c) => c.kind)), body.changeover?.items)) {
      return NextResponse.json(changeoverRequired(checks), { status: 409 });
    }

    const id = crypto.randomUUID();
    const ts = now();
    const startsUse = current.state === "full";
    const gate = siloIsGate(siloNum, "in_use", current.lot_id);
    const free = blockNoFreeGate(finalBlockNo);

    // One-lot-per-silo concurrency pattern — see lib/productionSilos.ts.
    const stmts = [];
    if (startsUse) {
      stmts.push(transitionUpdate(DB, {
        siloNo: siloNum, from: "full", fromLotId: current.lot_id, to: "in_use", operatorId, ts,
      }));
    }
    stmts.push(DB.prepare(
      `INSERT INTO production_molding_blocks
         (id, session_id, block_no, block_size, silo, lot_no, rc_pct_open, rc_speed,
          virgin_pct_open, virgin_speed, mold_time, block_weight_lbs, operator_id, operator_name, created_at,
          bead_supplier, bead_type, density, silo_full_at,
          transition, transition_from, transition_from_lot, transition_usable, transition_note)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${gate.sql} AND ${free.sql}`
    ).bind(
      id, session_id,
      finalBlockNo, block_size ?? null, siloNum, current.lot_no,
      numOrNull(rc_pct_open), numOrNull(rc_speed),
      numOrNull(virgin_pct_open), numOrNull(virgin_speed),
      finalMoldTime, numOrNull(block_weight_lbs),
      operatorId, operatorName || operatorId,
      ts,
      // Bead snapshot from the silo row already loaded (full_at survives full -> in_use).
      current.bead_supplier, current.bead_type, current.density, current.full_at,
      transition ? 1 : 0, from, fromLot, usable, note,
      ...gate.binds, ...free.binds
    ));
    if (startsUse) {
      stmts.push(eventInsert(DB, {
        siloNo: siloNum, from: "full", to: "in_use", lotNo: current.lot_no, source: "molding", refId: id,
        operatorId, operatorName, ts,
        gates: [
          { sql: `EXISTS (SELECT 1 FROM production_molding_blocks WHERE id = ?)`, binds: [id] },
          siloStampGate(siloNum, operatorId, ts),
        ],
      }));
    }
    // Last, so the row's result index above stays put; each record is gated on the row insert.
    stmts.push(...checkInserts(DB, {
      checks, sessionKind: "molding", sessionId: session.id, rowId: id, userId: operatorId, userName: operatorName, ts,
    }));
    const results = await DB.batch(stmts);
    if (!results[startsUse ? 1 : 0].meta.changes) {
      // inv-01: another save took this number at the same moment.
      const owner = await blockNoOwner(DB, finalBlockNo);
      if (owner) return NextResponse.json(blockNoTakenBody(finalBlockNo, owner), { status: 409 });
      return NextResponse.json({ ok: false, error: "silo_state_changed" }, { status: 409 });
    }

    if (startsUse) {
      await logActivity(
        DB, "update", "production_silo", String(siloNum),
        `${operatorName || operatorId} started molding from ${current.label} (lot ${current.lot_no})`,
        { silo_no: siloNum, from: "full", to: "in_use", lot_no: current.lot_no, block_id: id }, operatorId
      );
    }
    if (checks.length) {
      await logActivity(
        DB, "create", "production_changeover_check", id,
        `${operatorName || operatorId} confirmed the changeover checklist (${checks.map((c) => c.kind).join(", ")})`,
        { block_id: id, session_id: session.id, checks }, operatorId
      );
    }

    return NextResponse.json(
      {
        ok: true, block_id: id, block_no: finalBlockNo, mold_time: finalMoldTime,
        lot_no: current.lot_no, silo: await getSilo(DB, siloNum),
      },
      { status: 201 }
    );
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
