// src/app/api/public/track/[token]/delivery/route.ts  ->  POST /v2/api/public/track/:token/delivery — trk-01
// PUBLIC (token is the credential). One JSON request carries the whole delivery (answers, signed-BOL photo, the
// stamped signed PDF, 0–4 damage photos) so the driver page can queue and retry it as a unit. Idempotent: a
// delivered load → { ok, stage: "delivered", already: true } with nothing written. Rules + writes:
// lib/logistics/driverTrack.ts recordDelivery.
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { recordDelivery, tokenLooksValid, validateDeliveryPayload } from "@/lib/logistics/driverTrack";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!tokenLooksValid(token)) return NextResponse.json({ ok: false, error: "expired_or_invalid" }, { status: 404 });
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const v = validateDeliveryPayload(raw);
  if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: v.status });
  try {
    const { env } = await getCloudflareContext();
    const r = await recordDelivery((env as any).DB, (env as any).BOL_PHOTOS, env as any, token, v.value);
    return NextResponse.json(r.body, { status: r.status });
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Couldn't record the delivery.", detail: String((e as Error)?.message || e) }, { status: 500 });
  }
}
