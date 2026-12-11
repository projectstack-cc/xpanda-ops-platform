// src/app/api/bols/swap-loads/route.ts  ->  POST /v2/api/bols/swap-loads  { job_id, load_a, load_b }
// ts-01: swap two trucks' freight on an order's BOLs, in place. Only the freight columns
// (truckSwap.SWAP_BOL_FIELDS + render_overrides.zoneColumns) trade; everything else (BOL #, load #,
// delivery time, carrier, trailer/seal/PRO, notes, access_token, signed docs, group/stop) stays with
// its load slot. Refused (409 locked) if either load is past loading under the BOL lock rule
// (isBolRowLocked). Neither load has a BOL -> { ok, swapped:false } (plan-only swap); only one ->
// 409 one_bol. Both rows are read first and written with explicit values in one DB.batch — never a
// self-referencing UPDATE ... (SELECT ... FROM bols WHERE id = <other>): in SQLite the second row
// would read the first row's NEW value (the INV 4650 hand-swap trap). No change-alert hook: editing
// the BOL is the change (same call chg-03 made for BOL PUT). The static segment beats bols/[id].
// Gate: middleware /v2/api/bols -> logistics.bol (POST -> edit) + requireBolEdit + the write fence.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { V2_LOGISTICS_WRITES_ENABLED } from "@/lib/logistics/writeFence";
import { requireBolEdit } from "@/lib/logistics/bolEmail";
import { isBolRowLocked } from "@/lib/logistics/bolDelete";
import { logActivity } from "@/lib/activityLog";
import { buildBolSwap, parseSwapRequest, type SwapBolRow } from "@/lib/logistics/truckSwap";

const SELECT_BOL =
  "SELECT id, bol_number, commodity_description, package_qty, handling_unit_qty, weight, load_manifest, render_overrides " +
  "FROM bols WHERE job_id = ? AND load_number = ? ORDER BY created_at DESC LIMIT 1";

const UPDATE_BOL =
  "UPDATE bols SET commodity_description = ?, package_qty = ?, handling_unit_qty = ?, weight = ?, load_manifest = ?, render_overrides = ? WHERE id = ?";

export async function POST(request: NextRequest) {
  if (!V2_LOGISTICS_WRITES_ENABLED) {
    return NextResponse.json(
      { ok: false, error: "v2 logistics writes disabled (read-only migration phase)" },
      { status: 501 }
    );
  }
  const denied = requireBolEdit(request);
  if (denied) return denied;

  const actorId = request.headers.get("X-User-Id") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = parseSwapRequest(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const { jobId, loadA, loadB } = parsed;

  try {
    const { DB } = await getEnv();
    const job = await DB.prepare("SELECT id, invoice_number FROM jobs WHERE id = ?").bind(jobId).first<any>();
    if (!job) return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });

    for (const load of [loadA, loadB]) {
      if (await isBolRowLocked(DB, { id: "", bol_number: null, job_id: jobId, load_number: load })) {
        return NextResponse.json(
          { ok: false, error: "locked", load, message: `Truck ${load} has shipped — its freight can't be swapped.` },
          { status: 409 }
        );
      }
    }

    const a = await DB.prepare(SELECT_BOL).bind(jobId, loadA).first<SwapBolRow>();
    const b = await DB.prepare(SELECT_BOL).bind(jobId, loadB).first<SwapBolRow>();
    if (!a && !b) return NextResponse.json({ ok: true, swapped: false });
    if (!a || !b) {
      return NextResponse.json(
        { ok: false, error: "one_bol", message: "Generate BOLs first — only one of these trucks has a BOL." },
        { status: 409 }
      );
    }

    const patches = buildBolSwap(a, b);
    await DB.batch(
      patches.map((p) =>
        DB.prepare(UPDATE_BOL).bind(
          p.values.commodity_description,
          p.values.package_qty,
          p.values.handling_unit_qty,
          p.values.weight,
          p.values.load_manifest,
          p.render_overrides,
          p.id
        )
      )
    );

    const summary = `Swapped freight: BOL #${a.bol_number ?? "?"} ↔ BOL #${b.bol_number ?? "?"} (INV ${job.invoice_number ?? "?"})`;
    const detail = { job_id: jobId, load_a: loadA, load_b: loadB, bol_a: a.bol_number, bol_b: b.bol_number };
    await logActivity(DB, "update", "bol", a.id, summary, detail, actorId);
    await logActivity(DB, "update", "bol", b.id, summary, detail, actorId);

    return NextResponse.json({
      ok: true,
      swapped: true,
      bols: [
        { id: a.id, bol_number: a.bol_number, load_number: loadA },
        { id: b.id, bol_number: b.bol_number, load_number: loadB },
      ],
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
