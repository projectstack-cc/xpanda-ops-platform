// src/app/api/cutting/hc-counts/route.ts  →  /v2/api/cutting/hc-counts (hc-01)
// Hole Cutter end-of-shift floor counts. Gated by the `/v2/api/cutting` → manufacturing.cutting row
// (GET view, POST edit).
//
// POST { holed_8, holed_10, blanks, shift?, note? } — whole numbers 0–9,999, all three required
//   (else 400 invalid_count { field }); shift "1st"|"2nd" (else 400 invalid_shift), default from
//   defaultCountShift (the operator's users.shift, else the shift ending / running now, ET); note
//   ≤ 200 (else 400 note_too_long). count_date = today ET. A second count for the same date + shift
//   is allowed (the newest counts). Same batch: hc_slots.on_hand ← holed_8 / holed_10 (8_hole /
//   10_hole) so existing readers stay right; total_holed is no longer touched. 201 { ok, count }.
// GET — { latest, recent (last 10 live), missing (ended shifts, last 2 days, with an hc run and no
//   count) } from lib/cutting/hcCounts.ts, each row with can_undo for the caller; plus default_shift
//   (what POST would pick now for the caller) to prefill the modal.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { canManageCutting } from "@/lib/blockInventory";
import { etParts } from "@/lib/cutting/shiftRisk";
import { defaultCountShift, loadHcCounts, validateCount } from "@/lib/cutting/hcCounts";

export async function GET(request: NextRequest) {
  const { DB } = await getEnv();
  const userId = request.headers.get("X-User-Id") || "";
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  try {
    const nowMs = Date.now();
    const [state, u] = await Promise.all([
      loadHcCounts(DB, nowMs, { id: userId, isManager: canManageCutting(request.headers) }),
      DB.prepare(`SELECT shift FROM users WHERE id = ?`).bind(userId).first<{ shift: string | null }>(),
    ]);
    const default_shift = defaultCountShift(u?.shift ?? null, etParts(new Date(nowMs)).minutes);
    return NextResponse.json({ ok: true, ...state, default_shift });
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
  const v = validateCount(body);
  if (!v.ok) {
    return NextResponse.json(
      { ok: false, error: v.error, field: v.field ?? null, detail: "Counts are whole numbers 0–9,999; shift 1st or 2nd; note ≤ 200." },
      { status: 400 }
    );
  }

  try {
    const nowMs = Date.now();
    const et = etParts(new Date(nowMs));
    let shift = v.value.shift;
    if (!shift) {
      const u = await DB.prepare(`SELECT shift FROM users WHERE id = ?`).bind(operatorId).first<{ shift: string | null }>();
      shift = defaultCountShift(u?.shift ?? null, et.minutes);
    }
    const id = crypto.randomUUID();
    const ts = new Date(nowMs).toISOString().replace("T", " ").slice(0, 19);
    const { holed_8, holed_10, blanks, note } = v.value;

    await DB.batch([
      DB.prepare(
        `INSERT INTO hc_counts (id, count_date, shift, holed_8, holed_10, blanks, note, operator_id, operator_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, et.ymd, shift, holed_8, holed_10, blanks, note, operatorId, operatorName || null, ts),
      DB.prepare(`UPDATE hc_slots SET on_hand = ?, updated_at = ? WHERE slot_key = '8_hole'`).bind(holed_8, ts),
      DB.prepare(`UPDATE hc_slots SET on_hand = ?, updated_at = ? WHERE slot_key = '10_hole'`).bind(holed_10, ts),
    ]);

    await logActivity(
      DB, "create", "hc_count", id,
      `${operatorName || operatorId} saved the Hole Cutter floor count for ${shift} shift ${et.ymd}: ` +
        `8-hole ${holed_8} · 10-hole ${holed_10} · blanks ${blanks}`,
      { count_date: et.ymd, shift, holed_8, holed_10, blanks, note },
      operatorId
    );

    return NextResponse.json(
      {
        ok: true,
        count: { id, count_date: et.ymd, shift, holed_8, holed_10, blanks, note, operator_name: operatorName || null, created_at: ts, can_undo: true },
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
