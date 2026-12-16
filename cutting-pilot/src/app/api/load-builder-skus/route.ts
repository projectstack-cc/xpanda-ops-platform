// src/app/api/load-builder-skus/route.ts  →  GET /v2/api/load-builder-skus
// api-01: 1:1 port of the GET branch of legacy handleApiLoadBuilderSkus (_worker.js/routes/bols.js).
// Returns a BARE array of mapPartToSku rows (not { ok, data }). POST/PUT/DELETE, /seed and /all have
// no v2 caller and stay on legacy only; every other method here is 405.
// Gated on logistics.load-builder (middleware PERMISSION_MAP, mirrors legacy API_PERMISSION_MAP).
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { mapPartToSku } from "@/lib/partsLibrary";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  const { DB } = await getEnv();
  if (!DB) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);
  const result = await DB.prepare(
    "SELECT * FROM parts ORDER BY sort_order ASC, height_in ASC, name ASC"
  ).all();
  return json((result.results || []).map((r) => mapPartToSku(r as Record<string, any>)));
}

const notAllowed = async () => json({ ok: false, error: "Method Not Allowed" }, 405);
export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
