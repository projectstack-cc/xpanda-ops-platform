// src/app/api/logistics/price-flag/route.ts  →  POST /v2/api/logistics/price-flag
// pflag-01: save the reviewer's reason + note on a flagged freight invoice line.
// Gated by middleware's /v2/api/logistics -> logistics.dashboard rule.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { FLAG_REASONS, PRICE_FLAG_COLUMNS, priceFlagFromRow, type FlagReason } from "@/lib/logistics/priceFlag";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { invoiceNumber?: string; lineNo?: number; reason?: string | null; note?: string | null };
    const invoiceNumber = (body.invoiceNumber ?? "").trim();
    const lineNo = Number(body.lineNo);
    const reason = body.reason ?? null;
    const note = (body.note ?? "").trim().slice(0, 500) || null;
    if (!invoiceNumber || !Number.isInteger(lineNo)) {
      return NextResponse.json({ ok: false, error: "Missing invoiceNumber or lineNo." }, { status: 400 });
    }
    if (reason !== null && !FLAG_REASONS.includes(reason as FlagReason)) {
      return NextResponse.json({ ok: false, error: "Unknown reason." }, { status: 400 });
    }

    const { DB } = await getEnv();
    const existing = await DB.prepare(
      `SELECT price_flag FROM freight_invoice_lines WHERE invoice_number = ? AND line_no = ?`
    )
      .bind(invoiceNumber, lineNo)
      .first<{ price_flag: string | null }>();
    if (!existing) return NextResponse.json({ ok: false, error: "Line not found." }, { status: 404 });

    const by = req.headers.get("X-User-Name") || null;
    const at = reason || note ? new Date().toISOString() : null;
    await DB.prepare(
      `UPDATE freight_invoice_lines
       SET flag_reason = ?, flag_note = ?, flag_reviewed_by = ?, flag_reviewed_at = ?
       WHERE invoice_number = ? AND line_no = ?`
    )
      .bind(reason, note, reason || note ? by : null, at, invoiceNumber, lineNo)
      .run();

    await logActivity(
      DB,
      "update",
      "freight_invoice_line",
      `${invoiceNumber}:${lineNo}`,
      `Price flag reviewed — ${reason ?? "cleared"}${note ? ` (${note})` : ""}`,
      { invoiceNumber, lineNo, reason, note, priceFlag: existing.price_flag },
      req.headers.get("X-User-Id") || null
    );

    const row = await DB.prepare(
      `SELECT ${PRICE_FLAG_COLUMNS} FROM freight_invoice_lines WHERE invoice_number = ? AND line_no = ?`
    )
      .bind(invoiceNumber, lineNo)
      .first<Record<string, any>>();
    return NextResponse.json({ ok: true, priceFlag: row ? priceFlagFromRow(row) : null });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
