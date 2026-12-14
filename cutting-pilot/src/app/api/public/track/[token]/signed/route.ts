// src/app/api/public/track/[token]/signed/route.ts  ->  GET /v2/api/public/track/:token/signed — trk-01
// PUBLIC (token is the credential). Streams the newest original_signed PDF for the token's BOL, for 24 h after
// delivery (signed_copy_until); then 404 `expired`. The R2 key is only ever resolved server-side.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { signedCopy, tokenLooksValid } from "@/lib/logistics/driverTrack";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!tokenLooksValid(token)) return NextResponse.json({ ok: false, error: "expired_or_invalid" }, { status: 404 });
  try {
    const { DB, BOL_PHOTOS } = await getEnv();
    const r = await signedCopy(DB, token, Date.now());
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 404 });
    const obj = await BOL_PHOTOS.get(r.key);
    if (!obj) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    const safeNum = r.bolNumber.replace(/[^A-Za-z0-9._-]/g, "") || "copy";
    return new Response(obj.body as unknown as ReadableStream, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="BOL-${safeNum}-signed.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Couldn't load the signed copy.", detail: String((e as Error)?.message || e) }, { status: 500 });
  }
}
