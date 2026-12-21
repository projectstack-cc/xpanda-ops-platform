// src/app/api/production/molding/blocks/[id]/route.ts  →  /v2/api/production/molding/blocks/:id
// Row-level edit/delete for a Molding block. Locked to the parent session's open status;
// blocked entirely if the parent sheet is soft-deleted. Operator is not editable.
// mold-01: the usable decision / note of a transition block may still be saved on a closed sheet.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { canManageProduction, siloNoOrNull } from "@/lib/productionSilos";
import { deriveBlockBeadSnapshot } from "@/lib/productionRecipes";
import {
  checkTransitionFrom, parseTransitionFlag, parseTransitionNote, parseTransitionUsable, transitionFromLot,
} from "@/lib/productionTransition";
import { blockNoFreeGate, blockNoOwner, blockNoTakenBody, canonicalBlockNo } from "@/lib/productionBlockNo";

const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);

function numOrNull(v: any): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { DB } = await getEnv();
  const actorId = request.headers.get("X-User-Id") || "";
  const actorName = request.headers.get("X-User-Name") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let p: any;
  try {
    p = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  // Silo / lot on an existing row are manager-only corrections (prod-b-02).
  const touchesSiloLot = p && typeof p === "object" && ("silo" in p || "lot_no" in p);
  if (touchesSiloLot && !canManageProduction(request.headers)) {
    return NextResponse.json({ ok: false, error: "manage_required" }, { status: 403 });
  }

  try {
    const lock = await DB.prepare(
      `SELECT s.id AS sheet_id, s.status, s.deleted_at, s.block_type, s.created_at AS sheet_created_at,
              b.silo, b.lot_no, b.created_at, b.block_weight_lbs, b.transition
         FROM production_molding_blocks b
         JOIN production_molding_sessions s ON s.id = b.session_id
        WHERE b.id = ?`
    ).bind(id).first<{
      sheet_id: string; status: string; deleted_at: string | null; block_type: string | null; sheet_created_at: string;
      silo: number | null; lot_no: string | null; created_at: string; block_weight_lbs: number | null;
      transition: number;
    }>();
    if (!lock || lock.deleted_at !== null) {
      return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });
    }
    const keys = p && typeof p === "object" ? Object.keys(p) : [];
    const decisionOnly =
      lock.transition === 1 && keys.length > 0 && keys.every((k) => k === "transition_usable" || k === "transition_note");
    if (lock.status === "closed" && !decisionOnly) {
      return NextResponse.json({ ok: false, error: "sheet_closed" }, { status: 409 });
    }

    const sets: string[] = [];
    const binds: any[] = [];
    const changed: string[] = [];

    // inv-01: a number another block already has (any sheet, 30 days) is refused.
    let newBlockNo: string | null = null;
    if ("block_no" in p) {
      newBlockNo = typeof p.block_no === "string" ? canonicalBlockNo(p.block_no) || null : null;
      if (newBlockNo) {
        const owner = await blockNoOwner(DB, newBlockNo, id);
        if (owner) return NextResponse.json(blockNoTakenBody(newBlockNo, owner), { status: 409 });
      }
      sets.push("block_no = ?"); binds.push(newBlockNo); changed.push("block_no");
    }
    if ("block_size" in p) {
      // chk-03: a size can be changed but never cleared. Older blocks without one are left as they are.
      if (typeof p.block_size !== "string" || !p.block_size.trim()) {
        return NextResponse.json({ ok: false, error: "block_size_required" }, { status: 400 });
      }
      sets.push("block_size = ?"); binds.push(p.block_size); changed.push("block_size");
    }
    // No silo state transitions on PATCH — state corrections go through manage/silos/[no].
    if ("silo" in p) {
      const siloNo = siloNoOrNull(p.silo);
      if (siloNo === null) return NextResponse.json({ ok: false, error: "silo_invalid" }, { status: 400 });
      sets.push("silo = ?"); binds.push(siloNo); changed.push("silo");
    }
    if ("lot_no" in p) {
      const lotInput = typeof p.lot_no === "string" ? p.lot_no.trim() : "";
      const lot = lotInput
        ? await DB.prepare(
            `SELECT lot_no FROM production_bead_lots WHERE lot_no = ? LIMIT 1`
          ).bind(lotInput).first<{ lot_no: string }>()
        : null;
      if (!lot) return NextResponse.json({ ok: false, error: "lot_unknown" }, { status: 400 });
      sets.push("lot_no = ?"); binds.push(lot.lot_no); changed.push("lot_no");
    }
    if ("rc_pct_open" in p) { sets.push("rc_pct_open = ?"); binds.push(numOrNull(p.rc_pct_open)); changed.push("rc_pct_open"); }
    if ("rc_speed" in p) { sets.push("rc_speed = ?"); binds.push(numOrNull(p.rc_speed)); changed.push("rc_speed"); }
    if ("virgin_pct_open" in p) { sets.push("virgin_pct_open = ?"); binds.push(numOrNull(p.virgin_pct_open)); changed.push("virgin_pct_open"); }
    if ("virgin_speed" in p) { sets.push("virgin_speed = ?"); binds.push(numOrNull(p.virgin_speed)); changed.push("virgin_speed"); }
    if ("block_weight_lbs" in p) { sets.push("block_weight_lbs = ?"); binds.push(numOrNull(p.block_weight_lbs)); changed.push("block_weight_lbs"); }
    if ("mold_time" in p) { sets.push("mold_time = ?"); binds.push(p.mold_time ?? null); changed.push("mold_time"); }

    // Transition fields. Judged on the row as it will be: turning it off clears the other four and
    // needs a weight; turning it on (or changing "from") validates "from" and re-stamps its lot.
    const isTransition = "transition" in p ? parseTransitionFlag(p.transition) : lock.transition === 1;
    if (isTransition === undefined) {
      return NextResponse.json({ ok: false, error: "invalid_param", detail: "transition" }, { status: 400 });
    }
    const touchesDetail = "transition_from" in p || "transition_usable" in p || "transition_note" in p;
    if (!isTransition && touchesDetail && !("transition" in p)) {
      return NextResponse.json({ ok: false, error: "not_transition_block" }, { status: 400 });
    }
    if (!isTransition && ("transition" in p || "block_weight_lbs" in p)) {
      const weight = "block_weight_lbs" in p ? numOrNull(p.block_weight_lbs) : lock.block_weight_lbs;
      if (weight === null) return NextResponse.json({ ok: false, error: "weight_required" }, { status: 400 });
    }
    if ("transition" in p) { sets.push("transition = ?"); binds.push(isTransition ? 1 : 0); changed.push("transition"); }
    if (!isTransition && "transition" in p) {
      sets.push("transition_from = NULL", "transition_from_lot = NULL", "transition_usable = NULL", "transition_note = NULL");
    }
    if (isTransition) {
      if ("transition_from" in p || lock.transition !== 1) {
        const checked = await checkTransitionFrom(DB, p.transition_from, lock.block_type);
        if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
        sets.push("transition_from = ?", "transition_from_lot = ?");
        binds.push(
          checked.from,
          await transitionFromLot(DB, { id: lock.sheet_id, created_at: lock.sheet_created_at }, checked.from)
        );
        changed.push("transition_from");
      }
      if ("transition_usable" in p) {
        const usable = parseTransitionUsable(p.transition_usable);
        if (usable === undefined) {
          return NextResponse.json({ ok: false, error: "invalid_param", detail: "transition_usable" }, { status: 400 });
        }
        sets.push("transition_usable = ?"); binds.push(usable); changed.push("transition_usable");
      }
      if ("transition_note" in p) {
        const note = parseTransitionNote(p.transition_note);
        if (note === undefined) {
          return NextResponse.json({ ok: false, error: "transition_note_invalid" }, { status: 400 });
        }
        sets.push("transition_note = ?"); binds.push(note); changed.push("transition_note");
      }
    }

    // Manager silo/lot correction: re-derive the bead snapshot from history, never keep stale values.
    if (changed.includes("silo") || changed.includes("lot_no")) {
      const effSilo = "silo" in p ? siloNoOrNull(p.silo) : lock.silo;
      const effLot = "lot_no" in p ? String(p.lot_no).trim() : lock.lot_no; // validated exact match above
      const snap = await deriveBlockBeadSnapshot(DB, effSilo, effLot, lock.created_at);
      sets.push("bead_supplier = ?", "bead_type = ?", "density = ?", "silo_full_at = ?");
      binds.push(snap.bead_supplier, snap.bead_type, snap.density, snap.silo_full_at);
      changed.push("bead_snapshot");
    }

    if (!sets.length) return NextResponse.json({ ok: false, error: "Nothing to update." }, { status: 400 });

    const ts = now();
    sets.push("updated_at = ?");
    binds.push(ts);

    const free = newBlockNo ? blockNoFreeGate(newBlockNo, id) : null;
    const result = await DB.prepare(
      `UPDATE production_molding_blocks SET ${sets.join(", ")} WHERE id = ?${free ? ` AND ${free.sql}` : ""}`
    ).bind(...binds, id, ...(free ? free.binds : [])).run();
    if (!result.meta.changes) {
      if (newBlockNo) {
        const owner = await blockNoOwner(DB, newBlockNo, id);
        if (owner) return NextResponse.json(blockNoTakenBody(newBlockNo, owner), { status: 409 });
      }
      return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });
    }

    await logActivity(
      DB, "update", "production_molding_block", id,
      `${actorName || actorId} edited a Molding block`,
      { block_id: id, fields: changed }, actorId
    );

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { DB } = await getEnv();
  const actorId = request.headers.get("X-User-Id") || "";
  const actorName = request.headers.get("X-User-Name") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  try {
    const lock = await DB.prepare(
      `SELECT s.status, s.deleted_at, b.session_id FROM production_molding_blocks b
         JOIN production_molding_sessions s ON s.id = b.session_id
        WHERE b.id = ?`
    ).bind(id).first<{ status: string; deleted_at: string | null; session_id: string }>();
    if (!lock || lock.deleted_at !== null) {
      return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });
    }
    if (lock.status === "closed") {
      return NextResponse.json({ ok: false, error: "sheet_closed" }, { status: 409 });
    }

    // chk-01: the block's changeover record(s) go with it.
    const [result] = await DB.batch([
      DB.prepare(`DELETE FROM production_molding_blocks WHERE id = ?`).bind(id),
      DB.prepare(`DELETE FROM production_changeover_checks WHERE row_id = ?`).bind(id),
    ]);
    if (!result.meta.changes) return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });

    await logActivity(
      DB, "delete", "production_molding_block", id,
      `${actorName || actorId} deleted a Molding block`,
      { block_id: id, session_id: lock.session_id }, actorId
    );

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
