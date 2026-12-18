// src/app/api/production/expansion/sessions/[id]/route.ts  →  /v2/api/production/expansion/sessions/:id
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { normDensity, resolveExpansionRecipe } from "@/lib/productionRecipes";
import { parseExpansionRecipe } from "@/lib/productionExpansionRecipe";
import { sheetChecks } from "@/lib/productionChangeover";

const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);

function numOrNull(v: any): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { DB } = await getEnv();
  try {
    const session = await DB.prepare(
      `SELECT * FROM production_expansion_sessions WHERE id = ? AND deleted_at IS NULL`
    ).bind(id).first<any>();
    if (!session) return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });

    const batches = await DB.prepare(
      `SELECT * FROM production_expansion_batches WHERE session_id = ? ORDER BY created_at ASC`
    ).bind(id).all();

    const changeover_checks = await sheetChecks(DB, "expansion", id);

    return NextResponse.json({ ok: true, session, batches: batches.results ?? [], changeover_checks });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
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

  try {
    const existing = await DB.prepare(
      `SELECT status, bead_supplier, bead_type, density FROM production_expansion_sessions WHERE id = ? AND deleted_at IS NULL`
    ).bind(id).first<{ status: string; bead_supplier: string | null; bead_type: string | null; density: number | null }>();
    if (!existing) return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });

    const sets: string[] = [];
    const binds: any[] = [];
    const changed: string[] = [];

    if ("bead_supplier" in p || "bead_type" in p) {
      const supplier = "bead_supplier" in p ? p.bead_supplier : existing.bead_supplier;
      const type = "bead_type" in p ? p.bead_type : existing.bead_type;
      if (!supplier || !type) {
        return NextResponse.json({ ok: false, error: "unknown_bead_type" }, { status: 400 });
      }
      const supplierOption = await DB.prepare(
        `SELECT id FROM production_options WHERE kind = 'bead_supplier' AND value = ? AND active = 1`
      ).bind(supplier).first<{ id: string }>();
      const typeOption = await DB.prepare(
        `SELECT id FROM production_options WHERE kind = 'bead_type' AND grp = ? AND value = ? AND active = 1`
      ).bind(supplier, type).first<{ id: string }>();
      if (!supplierOption || !typeOption) {
        return NextResponse.json({ ok: false, error: "unknown_bead_type" }, { status: 400 });
      }
      if ("bead_supplier" in p) { sets.push("bead_supplier = ?"); binds.push(supplier); changed.push("bead_supplier"); }
      if ("bead_type" in p) { sets.push("bead_type = ?"); binds.push(type); changed.push("bead_type"); }
    }

    if ("status" in p) {
      if (p.status !== "open" && p.status !== "closed") {
        return NextResponse.json({ ok: false, error: "Invalid status." }, { status: 400 });
      }
      // mold-02: the finish time is the moment the sheet closes. Closing a closed sheet changes nothing
      // (the CASE covers two closes at once); reopening clears it. Never taken from the client.
      if (!(p.status === "closed" && existing.status === "closed")) {
        sets.push("status = ?");
        binds.push(p.status);
        if (p.status === "closed") {
          sets.push("closed_at = CASE WHEN status = 'closed' THEN closed_at ELSE ? END");
          binds.push(now());
        } else {
          sets.push("closed_at = NULL");
        }
        changed.push("status");
      }
    }
    // prod-d-02: density is locked once the sheet has batches (the silo + blocks snapshot it at
    // fill). Re-sending the same (normalized) density is a no-op for this check.
    if ("density" in p && normDensity(p.density) !== normDensity(existing.density)) {
      const cnt = await DB.prepare(
        `SELECT COUNT(*) AS n FROM production_expansion_batches WHERE session_id = ?`
      ).bind(id).first<{ n: number }>();
      if ((cnt?.n ?? 0) > 0) return NextResponse.json({ ok: false, error: "density_locked" }, { status: 409 });
    }
    if ("density" in p) { sets.push("density = ?"); binds.push(normDensity(p.density)); changed.push("density"); }
    if ("target_weight_g" in p) { sets.push("target_weight_g = ?"); binds.push(numOrNull(p.target_weight_g)); changed.push("target_weight_g"); }

    // Re-resolve the recipe snapshot whenever a key field is touched (NULLs if no match).
    if ("bead_supplier" in p || "bead_type" in p || "density" in p) {
      const effSupplier = "bead_supplier" in p ? p.bead_supplier : existing.bead_supplier;
      const effType = "bead_type" in p ? p.bead_type : existing.bead_type;
      const effDensity = "density" in p ? normDensity(p.density) : existing.density;
      const recipe = await resolveExpansionRecipe(DB, effSupplier, effType, effDensity);
      sets.push("recipe_id = ?", "recipe_version = ?", "recipe_density = ?", "recipe_heating_time_s = ?", "recipe_expansion_json = ?");
      binds.push(recipe?.id ?? null, recipe?.version ?? null, recipe?.density ?? null, recipe?.heating_time_s ?? null, recipe?.expansion_json ?? null);
      changed.push("recipe");
      // rec-01: a different bead or density means a different target, so take the new recipe's
      // (NULL when blank or no match) unless this request sends one. Re-sending the same key
      // values keeps the sheet's target.
      const keyDiffers =
        effSupplier !== existing.bead_supplier ||
        effType !== existing.bead_type ||
        effDensity !== normDensity(existing.density);
      if (keyDiffers && !("target_weight_g" in p)) {
        sets.push("target_weight_g = ?");
        binds.push(parseExpansionRecipe(recipe?.expansion_json)?.target_g ?? null);
        changed.push("target_weight_g");
      }
    }

    if (!sets.length && "status" in p) return NextResponse.json({ ok: true }); // already closed
    if (!sets.length) return NextResponse.json({ ok: false, error: "Nothing to update." }, { status: 400 });
    sets.push("updated_at = ?");
    binds.push(now());

    const result = await DB.prepare(
      `UPDATE production_expansion_sessions SET ${sets.join(", ")} WHERE id = ?`
    ).bind(...binds, id).run();
    if (!result.meta.changes) return NextResponse.json({ ok: false, error: "sheet_not_found" }, { status: 404 });

    await logActivity(
      DB, "update", "production_expansion_session", id,
      `${actorName || actorId} edited an Expansion sheet`,
      { session_id: id, fields: changed }, actorId
    );

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Server error.", detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
