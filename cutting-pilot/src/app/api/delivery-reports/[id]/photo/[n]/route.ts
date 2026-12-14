// src/app/api/delivery-reports/[id]/photo/[n]/route.ts  ->  GET /v2/api/delivery-reports/:id/photo/:n — trk-03
// Streams damage photo n (from 1) of a driver delivery report from BOL_PHOTOS R2. The key is resolved server-side
// from delivery_reports.damage_photo_keys, never taken from the client. Gate: middleware /v2/api/delivery-reports →
// logistics.dashboard (view), the same as the shipment detail that lists these URLs.
import { getEnv } from "@/lib/db";
import { damagePhotoKey } from "@/lib/logistics/driverTrack";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await ctx.params;
  try {
    const { DB, BOL_PHOTOS } = await getEnv();
    const row = await DB.prepare("SELECT damage_photo_keys FROM delivery_reports WHERE id = ?").bind(id).first<{ damage_photo_keys: string | null }>();
    const key = row ? damagePhotoKey(row.damage_photo_keys, Number(n)) : null;
    if (!key) return new Response("Not found", { status: 404 });
    const obj = await BOL_PHOTOS.get(key);
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body as unknown as ReadableStream, {
      headers: { "Content-Type": obj.httpMetadata?.contentType || "image/jpeg", "Cache-Control": "private, max-age=300" },
    });
  } catch (e) {
    return new Response(`Server error: ${String((e as Error)?.message || e)}`, { status: 500 });
  }
}
