// src/app/api/assignable-users/route.ts  →  GET /v2/api/assignable-users
// api-01: 1:1 port of legacy handleApiAssignableUsers (_worker.js/routes/jobs.js, P333): active members
// of the "cutting team" role (by name). Legacy has NO API_PERMISSION_MAP row (any signed-in user), so
// this path deliberately has no middleware PERMISSION_MAP row either; anything but GET is 405.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  const { DB } = await getEnv();
  if (!DB) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);
  try {
    const rows = await DB.prepare(
      `SELECT DISTINCT u.id, u.display_name AS name, u.username
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r1 ON r1.id = ur.role_id
         LEFT JOIN roles r2 ON r2.id = u.role_id
        WHERE u.is_active = 1
          AND (LOWER(r1.name) = 'cutting team' OR LOWER(r2.name) = 'cutting team')
        ORDER BY u.display_name COLLATE NOCASE`
    ).all();
    return json({ ok: true, users: rows.results || [] });
  } catch (e: any) {
    return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
  }
}

const notAllowed = async () => json({ ok: false, error: "Method not allowed" }, 405);
export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
