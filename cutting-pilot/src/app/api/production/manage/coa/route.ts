// src/app/api/production/manage/coa/route.ts  →  POST /v2/api/production/manage/coa
// coa-01: save a supplier COA the manager already reviewed. One PDF = one delivery, one page = one lot.
// Multipart: `file` (PDF, 25 MB cap) + `meta` (JSON, the reviewed values; the server does not re-parse).
// Every bag is on hand immediately (no "expected" state): one `receive` ledger row per line, and two
// lines with the same lot stay two rows — never merged or dropped. Everything is validated first, then
// R2, then ONE D1 batch; a failed batch best-effort deletes the object. r2_key is never returned.
// Gated production.manage by the middleware prefix; re-checked here.
import { NextResponse, type NextRequest } from "next/server";
import type { D1PreparedStatement } from "@cloudflare/workers-types";
import { getEnv } from "@/lib/db";
import { logActivity } from "@/lib/activityLog";
import { sanitizeFilename } from "@/lib/marina/store";
import { BAG_SIZE, type CoaSupplier } from "@/lib/productionCoa";
import { etDateParts } from "@/lib/productionNumbering";
import { canManageProduction, now } from "@/lib/productionSilos";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_LINES = 30;
const MAX_TEXT = 60;

interface Line {
  page_no: number;
  bead_type: string;
  lot_no: string;
  weight: number | null;
  weight_unit: "kg" | "lb" | null;
  bags: number;
  pentane_pct: number | null;
  moisture_pct: number | null;
}

const fail = (error: string, status: number, detail?: string) =>
  NextResponse.json({ ok: false, error, ...(detail ? { detail } : {}) }, { status });

function str(v: unknown): string {
  return typeof v === "string" ? v.trim().slice(0, MAX_TEXT).trim() : "";
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;

// Some phones send a PDF with an empty or octet-stream type — accept those when the name ends .pdf.
function isPdf(file: File): boolean {
  if (file.type === "application/pdf") return true;
  return (file.type === "" || file.type === "application/octet-stream") && /\.pdf$/i.test(file.name || "");
}

export async function POST(request: NextRequest) {
  const { DB, BOL_PHOTOS } = await getEnv();
  const actorId = request.headers.get("X-User-Id") || "";
  const actorName = request.headers.get("X-User-Name") || "";
  if (!actorId) return fail("Unauthorized", 401);
  if (!canManageProduction(request.headers)) return fail("manage_required", 403);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("coa_file_invalid", 400, "Expected multipart form data.");
  }
  const file = form.get("file");
  if (!(file instanceof File) || !isPdf(file)) return fail("coa_file_invalid", 400, "A PDF file is required.");
  if (file.size > MAX_FILE_BYTES) return fail("coa_file_invalid", 400, `size: ${file.size}`);
  const bytes = await file.arrayBuffer();
  if (new TextDecoder("latin1").decode(bytes.slice(0, 5)) !== "%PDF-") {
    return fail("coa_file_invalid", 400, "The file is not a PDF.");
  }

  let meta: any;
  try {
    meta = JSON.parse(String(form.get("meta") ?? ""));
  } catch {
    return fail("coa_lines_invalid", 400, "meta is not valid JSON.");
  }

  const supplier = str(meta?.bead_supplier);
  const deliveryNo = str(meta?.delivery_no);
  const poNo = str(meta?.po_no) || null;
  const rawLines: any[] = Array.isArray(meta?.lines) ? meta.lines : [];

  if (!deliveryNo) return fail("coa_delivery_required", 400);
  if (
    rawLines.length < 1 || rawLines.length > MAX_LINES ||
    !isCount(meta?.page_count) || !rawLines.every((l) => isCount(l?.page_no))
  ) {
    return fail("coa_lines_invalid", 400);
  }

  const lines: Line[] = rawLines.map((l) => {
    const weight = numOrNull(l.weight);
    return {
      page_no: l.page_no,
      bead_type: str(l.bead_type),
      lot_no: str(l.lot_no),
      weight,
      weight_unit: weight !== null && (l.weight_unit === "kg" || l.weight_unit === "lb") ? l.weight_unit : null,
      bags: l.bags,
      pentane_pct: numOrNull(l.pentane_pct),
      moisture_pct: numOrNull(l.moisture_pct),
    };
  });

  try {
    const supplierOpt = supplier
      ? await DB.prepare(
          `SELECT id FROM production_options WHERE kind = 'bead_supplier' AND value = ? AND active = 1`
        ).bind(supplier).first<{ id: string }>()
      : null;
    if (!supplierOpt || !Object.keys(BAG_SIZE).includes(supplier)) return fail("unknown_supplier", 400);

    if (lines.some((l) => !l.lot_no)) return fail("lot_no_required", 400);
    if (lines.some((l) => !isCount(l.bags) || l.bags > 100)) return fail("bags_invalid", 400);

    const typeRows = await DB.prepare(
      `SELECT value FROM production_options WHERE kind = 'bead_type' AND grp = ? AND active = 1`
    ).bind(supplier).all<{ value: string }>();
    const activeTypes = new Set((typeRows.results ?? []).map((r) => r.value));
    const badType = lines.find((l) => !activeTypes.has(l.bead_type));
    if (badType) return fail("unknown_bead_type", 400, badType.bead_type);

    // Distinct lots in this delivery → bead type.
    const lotTypes = new Map<string, string>();
    for (const l of lines) {
      const seen = lotTypes.get(l.lot_no);
      if (seen !== undefined && seen !== l.bead_type) return fail("lot_conflict", 409, l.lot_no);
      lotTypes.set(l.lot_no, l.bead_type);
    }
    const lotNos = Array.from(lotTypes.keys());
    const existingRows = await DB.prepare(
      `SELECT id, lot_no, bead_type, active FROM production_bead_lots
       WHERE bead_supplier = ? AND lot_no IN (${lotNos.map(() => "?").join(",")})`
    ).bind(supplier, ...lotNos).all<{ id: string; lot_no: string; bead_type: string; active: number }>();
    const existing = new Map((existingRows.results ?? []).map((r) => [r.lot_no, r]));
    const clash = lotNos.find((no) => existing.has(no) && existing.get(no)!.bead_type !== lotTypes.get(no));
    if (clash) return fail("lot_conflict", 409, clash);

    const dup = await DB.prepare(
      `SELECT id FROM production_coa_files WHERE bead_supplier = ? AND delivery_no = ?`
    ).bind(supplier, deliveryNo).first<{ id: string }>();
    if (dup) return fail("coa_exists", 409);

    const fileId = crypto.randomUUID();
    const key = `production-coa/${fileId}.pdf`;
    const ts = now();
    const operatorName = actorName || actorId;
    const receivedDate = etDateParts().ymd;

    const stmts: D1PreparedStatement[] = [
      DB.prepare(
        `INSERT INTO production_coa_files
           (id, bead_supplier, delivery_no, po_no, r2_key, filename, size_bytes, page_count,
            uploaded_by_id, uploaded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        fileId, supplier, deliveryNo, poNo, key, sanitizeFilename(file.name, "pdf"), file.size, meta.page_count,
        actorId, operatorName, ts
      ),
    ];
    const lotIds = new Map<string, string>();
    for (const no of lotNos) {
      const found = existing.get(no);
      const lotId = found?.id ?? crypto.randomUUID();
      lotIds.set(no, lotId);
      if (!found) {
        stmts.push(
          DB.prepare(
            `INSERT INTO production_bead_lots
               (id, bead_supplier, bead_type, lot_no, label_weight, label_unit, po_no, received_date, notes,
                active, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, 'kg', ?, ?, NULL, 1, ?, ?)`
          ).bind(lotId, supplier, lotTypes.get(no)!, no, BAG_SIZE[supplier as CoaSupplier].kg, poNo, receivedDate, actorId, ts)
        );
      } else if (!found.active) {
        stmts.push(DB.prepare(`UPDATE production_bead_lots SET active = 1, updated_at = ? WHERE id = ?`).bind(ts, lotId));
      }
    }
    for (const l of lines) {
      const lotId = lotIds.get(l.lot_no)!;
      const ledgerId = crypto.randomUUID();
      stmts.push(
        DB.prepare(
          `INSERT INTO production_bead_ledger (id, lot_id, kind, bags, note, operator_id, operator_name, created_at)
           VALUES (?, ?, 'receive', ?, ?, ?, ?, ?)`
        ).bind(ledgerId, lotId, l.bags, `COA ${deliveryNo}`, actorId, operatorName, ts),
        DB.prepare(
          `INSERT INTO production_coa_lines
             (id, file_id, page_no, lot_id, ledger_id, bead_type, lot_no, weight, weight_unit, bags,
              pentane_pct, moisture_pct, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          crypto.randomUUID(), fileId, l.page_no, lotId, ledgerId, l.bead_type, l.lot_no, l.weight, l.weight_unit,
          l.bags, l.pentane_pct, l.moisture_pct, ts
        )
      );
    }

    await BOL_PHOTOS.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
    try {
      await DB.batch(stmts);
    } catch (e) {
      try { await BOL_PHOTOS.delete(key); } catch { /* best-effort */ }
      throw e;
    }

    const bags = lines.reduce((s, l) => s + l.bags, 0);
    await logActivity(
      DB, "create", "production_coa", fileId,
      `${operatorName} received ${bags} bag${bags === 1 ? "" : "s"} from ${supplier} COA, delivery ${deliveryNo}`,
      { file_id: fileId, bead_supplier: supplier, delivery_no: deliveryNo, po_no: poNo, lots: lotNos, bags }, actorId
    );

    return NextResponse.json({ ok: true, file_id: fileId, lots: lotNos.length, bags }, { status: 201 });
  } catch (e: any) {
    const msg = String(e?.message || e);
    // Lost a race with a simultaneous save; the batch rolled back, so nothing was written.
    if (/UNIQUE.*production_coa_files/i.test(msg)) return fail("coa_exists", 409);
    if (/UNIQUE.*production_bead_lots/i.test(msg)) return fail("lot_conflict", 409);
    return fail("Server error.", 500, msg);
  }
}
