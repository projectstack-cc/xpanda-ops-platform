// src/app/api/orders/check-invoices/route.ts  →  POST /v2/api/orders/check-invoices
// ord-dash-03: duplicate-invoice pre-check for the desk's batch packing-slip upload. Body
// { invoices: string[] } → trimmed, blanks dropped, de-duped, max 50 (else 400). Matches createJob's
// duplicate guard (trim(invoice_number), archived jobs count). The create's own 409 stays the final
// guard. Read-only — no logActivity. Gated on `orders` by middleware (existing /v2/api/orders row;
// POST = edit, same as the create it precedes).
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";

const MAX_INVOICES = 50;
const CHUNK = 90;

export interface ExistingInvoice {
  invoice_number: string;
  job_id: string;
  customer: string | null;
  archived: boolean;
}

export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON", detail: "Body must be { invoices: string[] }." }, { status: 400 });
  }
  if (!body || !Array.isArray(body.invoices)) {
    return NextResponse.json({ ok: false, error: "invoices must be a list.", detail: "Body must be { invoices: string[] }." }, { status: 400 });
  }
  const invoices = Array.from(
    new Set((body.invoices as unknown[]).map((v) => String(v ?? "").trim()).filter((v) => v !== ""))
  );
  if (invoices.length > MAX_INVOICES) {
    return NextResponse.json(
      { ok: false, error: `Too many invoices (max ${MAX_INVOICES}).`, detail: `Got ${invoices.length} distinct invoice numbers.` },
      { status: 400 },
    );
  }

  try {
    const { DB } = await getEnv();
    const existing: ExistingInvoice[] = [];
    for (let i = 0; i < invoices.length; i += CHUNK) {
      const chunk = invoices.slice(i, i + CHUNK);
      const rows = await DB.prepare(
        `SELECT id, trim(invoice_number) AS inv, customer, archived_at FROM jobs WHERE trim(invoice_number) IN (${chunk.map(() => "?").join(",")})`
      )
        .bind(...chunk)
        .all();
      for (const r of (rows.results ?? []) as any[]) {
        existing.push({
          invoice_number: String(r.inv),
          job_id: String(r.id),
          customer: r.customer ?? null,
          // Old local rows store the string 'null'; treat it as not archived.
          archived: r.archived_at != null && r.archived_at !== "" && r.archived_at !== "null",
        });
      }
    }
    return NextResponse.json({ ok: true, existing });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Couldn't check invoice numbers.", detail: String(e?.message || e) }, { status: 500 });
  }
}
