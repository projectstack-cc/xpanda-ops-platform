// src/app/api/orders/[id]/route.ts  →  PUT /v2/api/orders/:id
// P439 — in-place edit of an existing job from /v2/board's new OrderEditModal (Edit button).
// Mirrors the legacy /api/jobs PUT (`_worker.js/routes/jobs.js` lines 575–860) but deliberately
// scoped down: NO trailer_group_id, archived_at, or packing_slip_pdf/key writes
// (out of scope for the v2 modal — trailer linking + packing-slip upload stay in their
// existing surfaces). board-lines-01: `processes` (which cutting lines the job needs) IS now
// written — names in, merged server-side so existing `completed` flags survive; removing a line
// that is in_progress on /v2/cutting is a 409. Pills/completion stay on v2 cutting. Replaces line_items wholesale (DELETE + reinsert, same
// as legacy), recomputes HB chunks, reconciles loading_assignments to load_count (skipped for
// customer pickup), and sets ship_to_verified = "unverified" whenever any ship-to field is
// in the payload. Activity log mirrors the v2 board PUT (entity_type=job, action=update).
// Status guard mirrors the existing /v2/api/board/:id PUT rule — loading/shipped jobs can't
// change status away from themselves. Middleware auto-gates this on `orders` (view/edit);
// no new permission key.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { canJobAction } from "@/lib/jobPerms";
import { boardStatusChangeError } from "@/lib/board/statusOptions";
import { LINE_REQUIRED_MESSAGE, PROCESS_NAMES, hasProductionLine, mergeProcesses, parseProcesses } from "@/lib/processes";
import { computeAndPersistHoleyChunks } from "@/lib/holeyChunks";
import { JOB_TO_SHIPMENT_SYNC, reconcileLoadingAssignments, syncJobFieldsToShipment, type JobSyncField } from "@/lib/logistics/jobSync";
import { propagateJobCarrierToBols } from "@/lib/logistics/bolCarrier";
import { replaceLineItemsPreservingIds, type LineItemRow } from "@/lib/lineItems";
import { linesMissingDims, missingDimsMessage } from "@/lib/orderLineDims";
import { SHIP_TO_KEYS, readLineSnaps, recordOrderChangeAlerts, type LineSnap } from "@/lib/changeAlerts";

const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);
const STATUSES = ["not_started", "in_production", "done", "loading", "shipped"];
const PRIORITIES = ["normal", "rush"];
const SOURCES = ["manual", "packing_slip"];
// slip-parse-03: ported verbatim from _worker.js/routes/jobs.js — zone columns round-trip on line-item replace.
function nullableInt(v: any): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
// Fields the legacy PUT allows as free-text columns. `packing_slip_filename` +
// `packing_slip_invoice` are intentionally excluded here — the modal does not upload a
// packing slip, and packing_slip_pdf/key are out of scope per the prompt.
const TEXT_FIELDS = [
  "customer", "po_number", "invoice_number", "ship_date", "ship_day",
  "location", "delivery_time", "carrier", "scrap_pickup",
  "sales_lead", "bol_info", "payment_info", "notes",
  "cutting_instructions", "packing_instructions", "contact_name", "contact_phone",
  "ship_to_company", "ship_to_attention", "ship_to_street", "ship_to_street2",
  "ship_to_city", "ship_to_state", "ship_to_zip",
];
// Any of these in the payload flips ship_to_verified back to "unverified" (mirrors legacy
// PUT jobs.js:715 behavior).
const SHIP_TO_FIELDS = [
  "ship_to_company", "ship_to_attention", "ship_to_street", "ship_to_street2",
  "ship_to_city", "ship_to_state", "ship_to_zip",
];

export async function PUT(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { DB } = await getEnv();
  const actorId = request.headers.get("X-User-Id") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let p: any;
  try { p = await request.json(); }
  catch { return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 }); }

  // ord-dims-01: a line with a part # or description must have dimensions. Checked here, ahead of
  // the jobs UPDATE (which runs before the line-item replace), so a rejected save writes nothing.
  if (Array.isArray(p.line_items)) {
    const dimsMsg = missingDimsMessage(p.line_items);
    if (dimsMsg) {
      return NextResponse.json(
        { ok: false, code: "line_missing_dims", error: dimsMsg, lines: linesMissingDims(p.line_items) },
        { status: 400 }
      );
    }
  }

  // Verify the job exists (and not archived). Same 404/400 contract as /v2/api/board/:id.
  const existing = await DB.prepare(
    // chg-01: ship-to, load_count, invoice_number and customer added for the change-warning diff.
    `SELECT id, status, archived_at, method, processes, carrier,
            ship_to_company, ship_to_attention, ship_to_street, ship_to_street2, ship_to_city, ship_to_state, ship_to_zip,
            load_count, invoice_number, customer
       FROM jobs WHERE id = ?`
  ).bind(id).first<any>();
  if (!existing) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  if (existing.archived_at) {
    return NextResponse.json({ ok: false, error: "Job is archived." }, { status: 400 });
  }

  // ord-pickup-01: customer pickup (jobs.method = 'customer pickup') is editable here. A switch TO
  // pickup is refused once loading has started on any load (bay, trailer #, photos or a non-awaiting
  // status), checked before anything is written.
  const wasPickup = String(existing.method ?? "").trim().toLowerCase() === "customer pickup";
  let nextPickup = wasPickup;
  let pickupChanged = false;
  if ("customer_pickup" in p) {
    nextPickup = p.customer_pickup === true || String(p.customer_pickup) === "true";
    pickupChanged = nextPickup !== wasPickup;
  }
  if (pickupChanged && nextPickup) {
    const started = await DB.prepare(
      `SELECT COUNT(*) AS cnt FROM loading_assignments la
        WHERE la.job_id = ?
          AND (la.loading_status != 'awaiting' OR la.bay_id IS NOT NULL OR COALESCE(la.trailer_number,'') != ''
               OR EXISTS (SELECT 1 FROM loading_photos lp WHERE lp.assignment_id = la.id))`
    ).bind(id).first<{ cnt: number }>();
    if (Number(started?.cnt || 0) > 0) {
      return NextResponse.json(
        { ok: false, code: "pickup_loading_started", error: "Loading has already started on this order, so it can't be switched to customer pickup." },
        { status: 409 }
      );
    }
  }
  // The method in effect after this save (feeds the loading_assignments reconcile).
  const effectiveMethod = "customer_pickup" in p ? (nextPickup ? "customer pickup" : "") : existing.method;

  const sets: string[] = [];
  const binds: any[] = [];
  const s = (v: any) => String(v ?? "").trim();

  // status — validate + apply the same loading/shipped rule the /v2/api/board/:id PUT enforces
  // (jb-15: no change out of those states, or into them).
  if ("status" in p) {
    const v = s(p.status);
    if (!STATUSES.includes(v)) return NextResponse.json({ ok: false, error: "Invalid status." }, { status: 400 });
    if (v !== existing.status && !canJobAction(request, "jobs.status")) {
      return NextResponse.json({ ok: false, error: "Changing job status requires Job Board — Change job status." }, { status: 403 });
    }
    const statusError = boardStatusChangeError(existing.status, v);
    if (statusError) return NextResponse.json({ ok: false, error: statusError }, { status: 400 });
    sets.push("status = ?"); binds.push(v);
  }

  if ("priority" in p) {
    const v = s(p.priority) || "normal";
    if (!PRIORITIES.includes(v)) return NextResponse.json({ ok: false, error: "Invalid priority." }, { status: 400 });
    sets.push("priority = ?"); binds.push(v);
  }
  if ("priority_level" in p) {
    const n = Number(p.priority_level);
    if (!Number.isInteger(n) || n < 0 || n > 3) {
      return NextResponse.json({ ok: false, error: "Invalid priority level." }, { status: 400 });
    }
    sets.push("priority_level = ?"); binds.push(n);
  }

  // Free-text columns (validated via legacy allowlist + ship_date format check).
  if ("ship_date" in p) {
    const v = s(p.ship_date);
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      return NextResponse.json({ ok: false, error: "Invalid ship_date. Use YYYY-MM-DD." }, { status: 400 });
    }
    sets.push("ship_date = ?"); binds.push(v);
  }
  for (const f of TEXT_FIELDS) {
    if (f === "ship_date") continue; // already handled above
    if (f in p) { sets.push(`${f} = ?`); binds.push(s(p[f])); }
  }
  // ord-pickup-01: only written when the pickup flag actually flips.
  if (pickupChanged) { sets.push("method = ?"); binds.push(nextPickup ? "customer pickup" : ""); }

  // Numeric coercion — mirror legacy defaults (load_count defaults to 1, total_bdft to 0).
  if ("load_count" in p) {
    sets.push("load_count = ?");
    binds.push(Number.isFinite(Number(p.load_count)) ? Number(p.load_count) : 1);
  }
  if ("total_bdft" in p) {
    sets.push("total_bdft = ?");
    binds.push(Number.isFinite(Number(p.total_bdft)) ? Number(p.total_bdft) : 0);
  }

  if ("confirmed_to_ship" in p) {
    sets.push("confirmed_to_ship = ?"); binds.push(p.confirmed_to_ship ? 1 : 0);
  }
  // board-lines-01: line assignment. Payload is a list of process names; completion flags are
  // preserved from the stored value. Never touches jobs.status or cutting_lines (the cutting
  // queue reconciles lazily from jobs.processes).
  if ("processes" in p) {
    if (!Array.isArray(p.processes) || !p.processes.every((x: any) => typeof x === "string")) {
      return NextResponse.json({ ok: false, error: "Invalid processes." }, { status: 400 });
    }
    const unknown = p.processes.filter((x: string) => !PROCESS_NAMES.includes(x));
    if (unknown.length) {
      return NextResponse.json(
        { ok: false, error: "Invalid processes.", detail: `Unknown line(s): ${unknown.join(", ")}` },
        { status: 400 }
      );
    }
    const prev = parseProcesses(existing.processes);
    const next = mergeProcesses(p.processes, prev);
    // ord-line-01: a live order must keep Main Line or Blue Line. Shipped jobs are exempt so old
    // records can be cleaned up (archived jobs are already rejected above).
    if (existing.status !== "shipped" && !hasProductionLine(next)) {
      return NextResponse.json({ ok: false, code: "line_required", error: LINE_REQUIRED_MESSAGE }, { status: 400 });
    }
    for (const removed of prev.filter((e) => !next.some((n) => n.name === e.name))) {
      const busy = await DB.prepare(
        "SELECT 1 FROM cutting_lines WHERE job_id = ? AND line = ? AND line_status = 'in_progress' LIMIT 1"
      ).bind(id, removed.name).first();
      if (busy) {
        return NextResponse.json(
          { ok: false, error: `Can't remove ${removed.name} — it's being cut right now.`, code: "line_in_progress" },
          { status: 409 }
        );
      }
    }
    sets.push("processes = ?"); binds.push(JSON.stringify(next));
  }
  if ("source" in p) {
    const v = s(p.source);
    if (!SOURCES.includes(v)) return NextResponse.json({ ok: false, error: "Invalid source." }, { status: 400 });
    sets.push("source = ?"); binds.push(v);
  }

  // Ship-to changed → mark unverified (mirrors legacy PUT jobs.js:715). Deliberately does
  // NOT touch ship_to_standardized or ship_to_verified_at — the modal doesn't expose Lob
  // verification, so we just invalidate the badge.
  if (SHIP_TO_FIELDS.some((f) => f in p)) {
    sets.push("ship_to_verified = ?"); binds.push("unverified");
  }

  if (
    sets.length === 0
    && !Array.isArray(p.line_items)
    && !("processes" in p)
    && !("load_count" in p)
  ) {
    return NextResponse.json({ ok: false, error: "Nothing to update." }, { status: 400 });
  }

  // If only line_items / load_count was sent (no column updates), still bump updated_at so
  // the row's activity-log timestamp tracks the save.
  if (sets.length === 0) sets.push("updated_at = ?"), binds.push(now());
  else sets.push("updated_at = ?"), binds.push(now());

  // chg-01: the lines as stored before this save, for the change-warning diff. Best-effort — a failed
  // read only skips the lines alert.
  let beforeLines: LineSnap[] | null = null;
  if (Array.isArray(p.line_items)) {
    try { beforeLines = await readLineSnaps(DB, id); }
    catch (e: any) { console.error("change-alerts: line pre-read failed:", String(e?.message || e)); }
  }
  let afterLines: LineSnap[] | null = null;

  try {
    // Persist main jobs row.
    await DB.prepare(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, id).run();

    // lgx-editmodal-01: mirror job-owned fields onto the job's outbound shipment (legacy jobs.js ~L1146
    // does this on every job PUT; v2 never did, so an order edit left /v2/logistics stale). Same coerced
    // values the job UPDATE bound above. Best-effort, exactly like legacy.
    const syncFields: Partial<Record<JobSyncField, string | number>> = {};
    for (const f of Object.keys(JOB_TO_SHIPMENT_SYNC) as JobSyncField[]) {
      if (!(f in p)) continue;
      if (f === "load_count") syncFields[f] = Number.isFinite(Number(p.load_count)) ? Number(p.load_count) : 1;
      else if (f === "total_bdft") syncFields[f] = Number.isFinite(Number(p.total_bdft)) ? Number(p.total_bdft) : 0;
      else syncFields[f] = s(p[f]);
    }
    try {
      await syncJobFieldsToShipment(DB, id, syncFields);
    } catch (e: any) {
      console.error("Job→Shipment field sync failed:", String(e?.message || e));
    }

    // bolc-01: carry a job carrier change onto unsigned BOLs still showing the old carrier.
    if ("carrier" in p) {
      await propagateJobCarrierToBols(DB, id, existing.carrier, s(p.carrier), actorId);
    }

    // Replace line items (mirrors legacy jobs.js) — cutting-ids-01: diffed against existing rows so
    // ids (and the cutting_line_progress keyed to them) survive the save. Same normalization as before.
    let replacedLineItems = false;
    if (Array.isArray(p.line_items)) {
      replacedLineItems = true;
      const rows: LineItemRow[] = p.line_items.map((raw: any) => {
        const li = raw ?? {};
        return {
          id: li.id ? String(li.id) : null,
          part_id: li.part_id ? s(li.part_id) : null,
          part_number: s(li.part_number), description: s(li.description),
          quantity: Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : 0,
          dimensions: s(li.dimensions), density: li.density ? s(li.density) : null,
          offload_seq: nullableInt(li.offload_seq), zone_label: li.zone_label ? s(li.zone_label) : null, zone_bdft: nullableInt(li.zone_bdft),
        };
      });
      const liStmts = await replaceLineItemsPreservingIds(DB, id, rows);
      if (liStmts.length) await DB.batch(liStmts);
      afterLines = rows;
    }

    // Reconcile loading_assignments to the new load_count (skip customer pickup — mirrors
    // legacy jobs.js:820–861). Best-effort; a reconcile failure never fails the PUT.
    // lgx-editmodal-01: hoisted verbatim into lib/logistics/jobSync.ts (shared with the shipments PUT).
    // ord-pickup-01: reconcile against the method in effect after this save, and also when pickup is
    // unchecked (creates one awaiting row per load). Target = sent load_count, else the stored one.
    if ("load_count" in p || (pickupChanged && !nextPickup)) {
      try {
        const targetLoads = Math.max(Number("load_count" in p ? p.load_count : existing.load_count) || 1, 1);
        await reconcileLoadingAssignments(DB, id, targetLoads, effectiveMethod);
      } catch (e: any) {
        console.error("Load count reconcile failed:", String(e?.message || e));
      }
    }
    // ord-pickup-01: switched to pickup → drop this job's untouched dock rows (the 409 check above
    // guarantees every row is untouched). Best-effort.
    if (pickupChanged && nextPickup) {
      try {
        await DB.prepare(
          `DELETE FROM loading_assignments
            WHERE job_id = ? AND loading_status = 'awaiting' AND bay_id IS NULL AND COALESCE(trailer_number,'') = ''
              AND NOT EXISTS (SELECT 1 FROM loading_photos lp WHERE lp.assignment_id = loading_assignments.id)`
        ).bind(id).run();
      } catch (e: any) {
        console.error("Pickup loading-assignment cleanup failed:", String(e?.message || e));
      }
    }
    // ord-pickup-01: targeted mirror of the method onto the shipment (method stays out of
    // JOB_TO_SHIPMENT_SYNC on purpose). Best-effort.
    if (pickupChanged) {
      try {
        await DB.prepare("UPDATE shipments SET method = ? WHERE job_id = ?").bind(nextPickup ? "customer pickup" : "", id).run();
      } catch (e: any) {
        console.error("Pickup shipment method mirror failed:", String(e?.message || e));
      }
    }

    // Recompute HB chunks if line items were replaced (mirrors P438 + legacy). Best-effort.
    if (replacedLineItems) {
      try {
        await computeAndPersistHoleyChunks(DB, id);
      } catch (e: any) {
        console.error("computeAndPersistHoleyChunks failed:", String(e?.message || e));
      }
    }

    // chg-01: change warnings (lines on both boards; bol for logistics when the job has BOLs). After the
    // save committed; recordOrderChangeAlerts never throws. Values coerced exactly as bound above.
    const shipAfter: Record<string, unknown> = {};
    for (const f of ["carrier", ...SHIP_TO_KEYS]) if (f in p) shipAfter[f] = s(p[f]);
    if ("customer_pickup" in p) shipAfter.method = nextPickup ? "customer pickup" : ""; // ord-pickup-01
    if ("load_count" in p) shipAfter.load_count = Number.isFinite(Number(p.load_count)) ? Number(p.load_count) : 1;
    await recordOrderChangeAlerts(DB, {
      jobId: id,
      job: { status: "status" in p ? s(p.status) : existing.status, archived_at: existing.archived_at },
      source: "order_edit",
      createdBy: actorId,
      beforeLines,
      afterLines,
      shipping: { before: existing, after: shipAfter },
    });

    // Activity log — same live schema as the v2 board PUT (cutting-pilot/src/app/api/board/[id]/route.ts
    // lines 80–92). via: "board-edit" so the audit trail distinguishes modal saves from the
    // quick-edit board PUT.
    try {
      const ts = now();
      const fields = Object.keys(p).filter((k) => k !== "id");
      await DB.prepare(
        `INSERT INTO activity_log
           (id, timestamp, action, entity_type, entity_id, summary, detail, user_id, created_at)
         VALUES (?, ?, 'update', 'job', ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(), ts, id,
        `Order updated via v2 board (${fields.join(", ")})`,
        JSON.stringify({ via: "board-edit", fields }),
        actorId, ts,
      ).run();
    } catch (e: any) { console.error("activity_log failed:", String(e?.message || e)); }

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
