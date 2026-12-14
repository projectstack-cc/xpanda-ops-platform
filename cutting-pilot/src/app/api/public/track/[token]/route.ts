// src/app/api/public/track/[token]/route.ts  ->  GET /v2/api/public/track/:token — trk-01
// PUBLIC (middleware exemption): the BOL access token in the URL is the credential. Driver lookup: stage + only
// the fields the driver page needs (never the whole bols row) + `pdf` (the BolRecord fields generatePdf reads, so
// the page can render the signed copy as legacy did). Delivered → minimal payload. Rules: lib/logistics/driverTrack.ts.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { lookup, tokenLooksValid } from "@/lib/logistics/driverTrack";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!tokenLooksValid(token)) return NextResponse.json({ ok: false, error: "expired_or_invalid" }, { status: 404 });
  try {
    const { DB } = await getEnv();
    const r = await lookup(DB, token);
    if (!r.found) return NextResponse.json({ ok: false, error: "expired_or_invalid" }, { status: 404 });
    return NextResponse.json(r.body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Couldn't look up this BOL.", detail: String((e as Error)?.message || e) }, { status: 500 });
  }
}
