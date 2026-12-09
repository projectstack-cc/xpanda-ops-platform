// src/app/api/notes/unviewed-count/route.ts  →  /v2/api/notes/unviewed-count
// Polled by the legacy homepage (P361) for the Shift Notes card indicator. Gated on `notes`
// view by middleware. Payload stays tiny — this is polled, not the note list itself.
// home-01: the two reads moved to lib/home/me.ts loadUnviewedNotes (shared with /v2/api/home/me); same response.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { loadUnviewedNotes } from "@/lib/home/me";

export async function GET() {
  const { DB } = await getEnv();
  try {
    const { count, latestSubject } = await loadUnviewedNotes(DB);

    return NextResponse.json({
      ok: true,
      unviewed_count: count,
      latest_subject: latestSubject,
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
