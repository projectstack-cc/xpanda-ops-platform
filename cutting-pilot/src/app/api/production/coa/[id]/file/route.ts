// src/app/api/production/coa/[id]/file/route.ts  →  GET /v2/api/production/coa/:id/file
// coa-01: streams the COA PDF inline from BOL_PHOTOS R2 (r2_key resolved server-side only). Gated
// production.log (view) by the general /v2/api/production middleware prefix.
import { type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { headerSafeFilename } from "@/lib/marina/store";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  try {
    const { DB, BOL_PHOTOS } = await getEnv();
    const row = await DB.prepare(`SELECT r2_key, filename FROM production_coa_files WHERE id = ?`)
      .bind(id).first<{ r2_key: string; filename: string }>();
    if (!row) return new Response("Not found", { status: 404 });
    const obj = await BOL_PHOTOS.get(row.r2_key);
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body as unknown as ReadableStream, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${headerSafeFilename(row.filename || "coa.pdf")}"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (e: any) {
    return new Response(`Server error: ${String(e?.message || e)}`, { status: 500 });
  }
}
