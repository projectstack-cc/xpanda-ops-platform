// src/app/api/public/track/[token]/pickup/route.ts  ->  POST /v2/api/public/track/:token/pickup — trk-01
// PUBLIC (token is the credential). Legacy /api/public/bol-pickup ported: idempotent (already in_transit /
// delivered → { ok, stage, already: true }). Rules: lib/logistics/driverTrack.ts confirmPickup.
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { confirmPickup, tokenLooksValid } from "@/lib/logistics/driverTrack";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!tokenLooksValid(token)) return NextResponse.json({ ok: false, error: "expired_or_invalid" }, { status: 404 });
  try {
    const { env } = await getCloudflareContext();
    const r = await confirmPickup((env as any).DB, env as any, token);
    return NextResponse.json(r.body, { status: r.status });
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Couldn't confirm pickup.", detail: String((e as Error)?.message || e) }, { status: 500 });
  }
}
