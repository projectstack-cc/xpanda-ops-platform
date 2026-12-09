// src/app/api/home/me/route.ts  →  GET /v2/api/home/me   (home-01)
// The floor home's "My day": the caller's tasks today and unviewed shift notes (home-02: no safety part).
// Unmapped in middleware (signed-in only, like the /v2 home page). Identity from the X-User-* headers only.
// Notes come back null without `notes` view.
// Tasks are always the caller's own, so they need no key.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { etToday } from "@/lib/safety/records";
import { headerCanView, loadMyTasks, loadNotes, type HomeMe } from "@/lib/home/me";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = (request.headers.get("X-User-Id") || "").trim();
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const canNotes = headerCanView(request.headers, "notes");
  try {
    const { DB } = await getEnv();
    const [tasks, notes] = await Promise.all([
      loadMyTasks(DB, etToday(), userId),
      canNotes ? loadNotes(DB) : Promise.resolve(null),
    ]);
    const body: HomeMe = { tasks, notes };
    return NextResponse.json({ ok: true, ...body }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
