// src/app/api/parts/route.ts  →  GET/POST/PUT/DELETE /v2/api/parts
// api-01: 1:1 port of legacy handleApiParts (_worker.js/routes/production.js) — same SQL, validation,
// status codes, error strings and response shapes. PUT/DELETE take the id in the JSON body, as legacy.
// Gated on manufacturing.calculators (middleware PERMISSION_MAP, mirrors legacy API_PERMISSION_MAP).
// The legacy route stays in place, unchanged.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

// Legacy nowSqlite(): "YYYY-MM-DD HH:MM:SS" for parts.created_at / updated_at.
function nowSqlite() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

// quickwin-01 (legacy buildPartUpdate): the 7 core fields are always written; each optional field only
// when its key is present. Column names come from this fixed whitelist, never from payload keys.
const PART_OPTIONAL_FIELDS: Array<[string, (v: any) => unknown]> = [
  ["name",           (v) => String(v || "").trim()],
  ["weight",         (v) => Number.isFinite(Number(v)) ? Number(v) : 1],
  ["color",          (v) => String(v || "#D97706").trim()],
  ["allow_rotation", (v) => v ? 1 : 0],
  ["sort_order",     (v) => Number.isFinite(Number(v)) ? Number(v) : 0],
  ["category",       (v) => String(v || "").trim()],
  ["parent_group",   (v) => String(v || "").trim()],
  ["bundle_qty",     (v) => parseInt(v, 10) || 0],
];

function buildPartUpdate(payload: any, core: Record<string, unknown>, now: string, id: string) {
  const sets  = ["part_number=?", "customer=?", "density_material=?", "length_in=?", "width_in=?", "height_in=?", "notes=?"];
  const binds: unknown[] = [core.part_number, core.customer, core.density_material, core.length_in, core.width_in, core.height_in, core.notes];
  const fields: string[] = [];
  for (const [col, norm] of PART_OPTIONAL_FIELDS) {
    if (payload[col] !== undefined) {
      sets.push(`${col}=?`);
      binds.push(norm(payload[col]));
      fields.push(col);
    }
  }
  sets.push("updated_at=?");
  binds.push(now, id);
  return { sql: `UPDATE parts SET ${sets.join(", ")} WHERE id=?`, binds, fields };
}

const actorOf = (request: NextRequest) => request.headers.get("X-User-Id") || null;

export async function GET() {
  const { DB } = await getEnv();
  if (!DB) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);
  try {
    const rows = await DB
      .prepare("SELECT * FROM parts ORDER BY category ASC, sort_order ASC, part_number ASC")
      .all();
    return json({ ok: true, parts: rows.results || [] });
  } catch (e: any) {
    return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
  }
}

export async function POST(request: NextRequest) {
  const { DB } = await getEnv();
  if (!DB) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);
  let payload: any;
  try { payload = await request.json(); }
  catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

  const part_number      = String(payload.part_number || "").trim();
  const name             = String(payload.name || payload.part_number || "").trim();
  const customer         = String(payload.customer || "").trim();
  const density_material = String(payload.density_material || "").trim();
  const length_in        = Number(payload.length_in);
  const width_in         = Number(payload.width_in);
  const height_in        = Number(payload.height_in);
  const weight           = Number.isFinite(Number(payload.weight)) ? Number(payload.weight) : 1;
  const notes            = String(payload.notes || "").trim();
  const color            = String(payload.color || "#D97706").trim();
  const allow_rotation   = payload.allow_rotation ? 1 : 0;
  const sort_order       = Number.isFinite(Number(payload.sort_order)) ? Number(payload.sort_order) : 0;
  const category         = String(payload.category || "").trim();
  const parent_group     = String(payload.parent_group || "").trim();
  const bundle_qty       = parseInt(payload.bundle_qty, 10) || 0;

  if (!part_number) return json({ ok: false, error: "Part number is required." }, 400);
  if (!Number.isFinite(length_in) || length_in <= 0) return json({ ok: false, error: "Length must be greater than 0." }, 400);
  if (!Number.isFinite(width_in)  || width_in  <= 0) return json({ ok: false, error: "Width must be greater than 0." }, 400);
  if (!Number.isFinite(height_in) || height_in <= 0) return json({ ok: false, error: "Height must be greater than 0." }, 400);

  const id  = crypto.randomUUID();
  const now = nowSqlite();

  try {
    await DB.prepare(
      `INSERT INTO parts (id, part_number, name, customer, density_material, length_in, width_in, height_in, weight, notes, color, allow_rotation, sort_order, category, parent_group, bundle_qty, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, part_number, name, customer, density_material, length_in, width_in, height_in, weight, notes, color, allow_rotation, sort_order, category, parent_group, bundle_qty, now, now).run();

    const part = await DB.prepare("SELECT * FROM parts WHERE id = ?").bind(id).first();
    await logActivity(DB, "create", "part", id,
      `Created part ${part_number}`,
      { part_number, customer, length_in, width_in, height_in },
      actorOf(request)
    );
    return json({ ok: true, message: "Part created.", part }, 201);
  } catch (e: any) {
    const msg = String(e?.message || e);
    if (/unique/i.test(msg) || /constraint/i.test(msg)) {
      return json({ ok: false, error: "A part with that number already exists.", code: "DUPLICATE_PART_NUMBER" }, 409);
    }
    return json({ ok: false, error: "Server error.", detail: msg }, 500);
  }
}

export async function PUT(request: NextRequest) {
  const { DB } = await getEnv();
  if (!DB) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);
  let payload: any;
  try { payload = await request.json(); }
  catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

  const id               = String(payload.id || "").trim();
  const part_number      = String(payload.part_number || "").trim();
  const customer         = String(payload.customer || "").trim();
  const density_material = String(payload.density_material || "").trim();
  const length_in        = Number(payload.length_in);
  const width_in         = Number(payload.width_in);
  const height_in        = Number(payload.height_in);
  const notes            = String(payload.notes || "").trim();

  if (!id) return json({ ok: false, error: "id is required." }, 400);
  if (!part_number) return json({ ok: false, error: "Part number is required." }, 400);
  if (!Number.isFinite(length_in) || length_in <= 0) return json({ ok: false, error: "Length must be greater than 0." }, 400);
  if (!Number.isFinite(width_in)  || width_in  <= 0) return json({ ok: false, error: "Width must be greater than 0." }, 400);
  if (!Number.isFinite(height_in) || height_in <= 0) return json({ ok: false, error: "Height must be greater than 0." }, 400);

  const existing = await DB.prepare("SELECT id FROM parts WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Part not found." }, 404);

  const now = nowSqlite();
  try {
    const upd = buildPartUpdate(payload,
      { part_number, customer, density_material, length_in, width_in, height_in, notes }, now, id);
    await DB.prepare(upd.sql).bind(...upd.binds).run();

    const part = await DB.prepare("SELECT * FROM parts WHERE id = ?").bind(id).first();
    await logActivity(DB, "update", "part", id,
      `Updated part ${part_number}`,
      { part_number, customer, length_in, width_in, height_in, fields: upd.fields },
      actorOf(request)
    );
    return json({ ok: true, message: "Part updated.", part });
  } catch (e: any) {
    const msg = String(e?.message || e);
    if (/unique/i.test(msg) || /constraint/i.test(msg)) {
      return json({ ok: false, error: "A part with that number already exists.", code: "DUPLICATE_PART_NUMBER" }, 409);
    }
    return json({ ok: false, error: "Server error.", detail: msg }, 500);
  }
}

export async function DELETE(request: NextRequest) {
  const { DB } = await getEnv();
  if (!DB) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);
  let payload: any;
  try { payload = await request.json(); }
  catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

  const id = String(payload.id || "").trim();
  if (!id) return json({ ok: false, error: "id is required." }, 400);

  const existing = await DB.prepare("SELECT id FROM parts WHERE id = ?").bind(id).first();
  if (!existing) return json({ ok: false, error: "Part not found." }, 404);

  try {
    await DB.prepare("DELETE FROM parts WHERE id = ?").bind(id).run();
    await logActivity(DB, "delete", "part", id, `Deleted part ${id}`, { id }, actorOf(request));
    return json({ ok: true, message: "Part deleted." });
  } catch (e: any) {
    return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
  }
}

export async function PATCH() {
  return json({ ok: false, error: "Method Not Allowed" }, 405);
}
