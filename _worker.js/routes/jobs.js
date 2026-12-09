import { json, logActivity, safeJsonParse } from '../lib/core.js';
import { propagateJobCarrierToBols } from '../lib/bol-carrier.js';
import { nestHoleyChunks, netHoleyChunks } from '../lib/holey-nester.js';
import { replaceLineItemsPreservingIds } from '../lib/lineItems.js';
import { readLineSnaps, recordOrderChangeAlerts } from '../lib/changeAlerts.js';

// ord-line-01: the floor (/v2/cutting) only runs these two lines; every live order needs one.
const PRODUCTION_LINES = ["Main Line", "Blue Line"]; // keep in sync with cutting-pilot/src/lib/processes.ts (ord-line-01)
const LINE_REQUIRED_MESSAGE = "Pick Main Line or Blue Line — without one the order never reaches the cutting floor.";
function hasProductionLine(procs) {
  return Array.isArray(procs) && procs.some(p => p && PRODUCTION_LINES.includes(typeof p === "string" ? p : String(p.name)));
}

// jb-16: most stops (jobs) one trailer group may hold. The board UIs mirror this; this is the real gate.
const MAX_TRAILER_GROUP_JOBS = 4;

// admin-07 — granular Job Board edit rights. Same header pattern as the jobs.manage checks below
// (X-User-Is-Admin / X-User-Permissions, set by index.js's session gate). Admins always pass.
function canJobAction(request, key) {
  if (request.headers.get("X-User-Is-Admin") === "1") return true;
  try { return JSON.parse(request.headers.get("X-User-Permissions") || "{}")?.[key]?.edit === true; }
  catch { return false; }
}

// P379: compute + persist the Holey Board chunk requirement for a job (server-authoritative).
// Reads the just-saved line items, resolves HB thickness from the parts catalog, runs the FFD
// nester, writes jobs.hb_chunks_required + hb_chunk_breakdown, and mutates the in-memory `job`
// so the response carries fresh values. Non-HB jobs (no HB line items) get NULL / NULL.
async function computeAndPersistHoleyChunks(db, jobId, job) {
  const rows = await db.prepare(
    `SELECT jli.quantity AS qty, p.height_in AS thickness,
            jli.part_id AS part_id, jli.part_number AS part_number
       FROM job_line_items jli
       JOIN parts p ON p.id = jli.part_id
      WHERE jli.job_id = ? AND p.category = 'Holey Board' AND p.height_in > 0
      ORDER BY jli.sort_order ASC`
  ).bind(jobId).all();

  const resultRows = rows.results || [];
  const items = resultRows.map(r => ({ thickness: Number(r.thickness), qty: Number(r.qty) }));

  // hb-onhand-01: `lines` for netHoleyChunks — quantities summed across duplicate part_ids,
  // in first-seen sort_order (resultRows is already ORDER BY jli.sort_order ASC above).
  const lineMap = new Map();
  for (const r of resultRows) {
    const existing = lineMap.get(r.part_id);
    if (existing) existing.qty += Number(r.qty);
    else lineMap.set(r.part_id, {
      part_id: r.part_id,
      part_number: r.part_number,
      thickness: Number(r.thickness),
      qty: Number(r.qty),
    });
  }
  const lines = Array.from(lineMap.values());

  let chunksRequired = null;
  let breakdownJson = null;
  if (items.length) {
    const res = nestHoleyChunks(items);   // defaults: height 50, kerf 0.079
    chunksRequired = res.chunks_required;

    res.lines = lines;
    const onHandRow = await db.prepare(`SELECT hb_on_hand FROM jobs WHERE id = ?`).bind(jobId).first();
    const parsedOnHand = safeJsonParse(onHandRow?.hb_on_hand, null);
    const net = netHoleyChunks(lines, parsedOnHand, res.chunks_required);
    if (net) res.net = net;

    breakdownJson = JSON.stringify(res);
  }

  await db.prepare(
    `UPDATE jobs SET hb_chunks_required = ?, hb_chunk_breakdown = ? WHERE id = ?`
  ).bind(chunksRequired, breakdownJson, jobId).run();

  if (job) {
    job.hb_chunks_required = chunksRequired;
    job.hb_chunk_breakdown = breakdownJson;
  }
}

// lbz-db-01: coerce an optional numeric zone field (offload_seq / zone_bdft). Number(null) === 0
// (finite), so null/''/undefined must be special-cased BEFORE the isFinite check, or a client
// sending that to explicitly clear the field would silently persist 0 instead of NULL.
function nullableInt(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function handleApiJobs(request, env) {
  const db = env.DB;
  if (!db) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);

  const url      = new URL(request.url);
  const parts    = url.pathname.split("/").filter(Boolean);
  const jobId    = parts.length >= 3 ? parts[2] : null;
  const subRoute = parts.length >= 4 ? parts[3] : null;

  // Columns returned in list responses — packing_slip_pdf is intentionally excluded (too large)
  const JOB_LIST_COLS = `
    j.id, j.status, j.archived_at, j.trailer_group_id, j.trailer_stop, j.customer, j.po_number, j.invoice_number, j.ship_date, j.ship_day,
    j.location, j.delivery_time, j.method, j.carrier, j.load_count, j.total_bdft,
    j.scrap_pickup, j.sales_lead, j.bol_info, j.payment_info, j.notes,
    j.cutting_instructions, j.packing_instructions, j.contact_name, j.contact_phone,
    j.priority, j.priority_level, j.confirmed_to_ship, j.processes, j.created_at, j.updated_at,
    j.hb_chunks_required, j.hb_chunk_breakdown, j.offload_zones_enabled, j.hb_on_hand,
    j.packing_slip_filename, j.packing_slip_invoice, j.source, j.ship_to_verified,
    j.ship_to_company, j.ship_to_attention, j.ship_to_street, j.ship_to_street2,
    j.ship_to_city, j.ship_to_state, j.ship_to_zip,
    CASE WHEN EXISTS (SELECT 1 FROM shipments s WHERE s.job_id = j.id AND s.direction = 'outbound') THEN 1 ELSE 0 END AS has_shipment,
    (SELECT GROUP_CONCAT(la.trailer_number, ', ')
       FROM loading_assignments la
      WHERE la.job_id = j.id
        AND COALESCE(la.trailer_number, '') != ''
        AND la.loading_status != 'archived') AS assigned_trailers,
    (SELECT la.loading_status
       FROM loading_assignments la
      WHERE la.job_id = j.id AND la.loading_status != 'archived'
      ORDER BY CASE la.loading_status
        WHEN 'loading' THEN 1 WHEN 'not_started' THEN 2 WHEN 'awaiting' THEN 3
        WHEN 'loaded' THEN 4 WHEN 'in_transit' THEN 5 WHEN 'delivered' THEN 6 ELSE 7 END
      LIMIT 1) AS loading_status_indicator,
    (SELECT json_group_array(json_object('n', la.load_number, 'd', la.ship_date, 's', la.loading_status))
       FROM loading_assignments la
      WHERE la.job_id = j.id AND la.loading_status != 'archived') AS loads_summary
  `;

  // ── GET /api/jobs/:id/packing-slip ───────────────────────────────────────
  if (request.method === "GET" && jobId && subRoute === "packing-slip") {
    try {
      const row = await db
        .prepare("SELECT packing_slip_key, packing_slip_pdf, packing_slip_filename FROM jobs WHERE id = ?")
        .bind(jobId).first();
      if (!row) return json({ ok: false, error: "Job not found." }, 404);

      const filename = row.packing_slip_filename || "packing-slip.pdf";
      const disposition = `inline; filename="${filename.replace(/"/g, '')}"`;

      // Prefer R2 key; fall back to legacy base64 for un-backfilled rows
      if (row.packing_slip_key) {
        const obj = await env.BOL_PHOTOS.get(row.packing_slip_key);
        if (!obj) return json({ ok: false, error: "Packing slip not found in storage." }, 404);
        return new Response(obj.body, {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": disposition,
            "Cache-Control": "private, max-age=3600",
          },
        });
      }
      if (row.packing_slip_pdf) {
        const binary = Uint8Array.from(atob(row.packing_slip_pdf), c => c.charCodeAt(0));
        return new Response(binary, {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": disposition,
            "Cache-Control": "private, max-age=3600",
          },
        });
      }
      return json({ ok: false, error: "No packing slip attached to this job." }, 404);
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // ── GET /api/jobs/:id/group — trailer_group_id membership, single query ────
  if (request.method === "GET" && jobId && subRoute === "group") {
    try {
      const job = await db.prepare("SELECT trailer_group_id FROM jobs WHERE id = ?").bind(jobId).first();
      if (!job) return json({ ok: false, error: "Job not found." }, 404);
      if (!job.trailer_group_id) return json({ ok: true, group_id: null, members: [] });

      const result = await db.prepare(
        // stops-01: stop order first (set stops ascending), unset stops last by invoice.
        "SELECT id, customer, invoice_number, po_number, ship_date, status, trailer_stop, archived_at FROM jobs WHERE trailer_group_id = ? ORDER BY trailer_stop IS NULL, trailer_stop, invoice_number ASC"
      ).bind(job.trailer_group_id).all();
      return json({ ok: true, group_id: job.trailer_group_id, members: result.results || [] });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // P333: job assignments (multi-assignee). Manager-gated writes.
  if (jobId && subRoute === "assignments") {
    if (request.method === "GET") {
      const rows = await db.prepare(
        `SELECT ja.user_id, u.display_name AS name, u.shift AS shift
           FROM job_assignments ja JOIN users u ON u.id = ja.user_id
          WHERE ja.job_id = ? ORDER BY u.display_name COLLATE NOCASE`
      ).bind(jobId).all();
      return json({ ok: true, assignees: rows.results || [] });
    }
    const isAdministrator = request.headers.get("X-User-Is-Admin") === "1";
    const userPerms = JSON.parse(request.headers.get("X-User-Permissions") || "{}");
    if (!isAdministrator && !(userPerms["jobs.manage"]?.edit)) {
      return json({ ok: false, error: "Manager access required to assign production." }, 403);
    }
    const actorId = request.headers.get("X-User-Id");
    if (request.method === "POST") {
      let body; try { body = await request.json(); } catch { return json({ ok:false, error:"Invalid JSON" }, 400); }
      const userId = body?.user_id;
      if (!userId) return json({ ok:false, error:"user_id required" }, 400);
      await db.prepare(
        `INSERT OR IGNORE INTO job_assignments (id, job_id, user_id, assigned_by, created_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      ).bind(crypto.randomUUID(), jobId, userId, actorId || null).run();
      await logActivity(db, "assign", "job", jobId, `Assigned user ${userId}`, { user_id: userId }, actorId);
      return json({ ok: true });
    }
    if (request.method === "DELETE") {
      const targetUser = parts[4] || null; // /api/jobs/:id/assignments/:userId
      if (!targetUser) return json({ ok:false, error:"user_id required in path" }, 400);
      await db.prepare(`DELETE FROM job_assignments WHERE job_id = ? AND user_id = ?`).bind(jobId, targetUser).run();
      await logActivity(db, "unassign", "job", jobId, `Unassigned user ${targetUser}`, { user_id: targetUser }, actorId);
      return json({ ok: true });
    }
  }

  // P356: job shifts (1st/2nd/3rd assignment), mirrors the P333 assignments block above.
  const VALID_SHIFTS = ["1st", "2nd", "3rd"];
  if (jobId && subRoute === "shifts") {
    if (request.method === "GET") {
      const rows = await db.prepare(
        `SELECT shift FROM job_shifts WHERE job_id = ? ORDER BY shift`
      ).bind(jobId).all();
      return json({ ok: true, shifts: (rows.results || []).map(r => r.shift) });
    }
    const isAdministrator = request.headers.get("X-User-Is-Admin") === "1";
    const userPerms = JSON.parse(request.headers.get("X-User-Permissions") || "{}");
    if (!isAdministrator && !(userPerms["jobs.manage"]?.edit)) {
      return json({ ok: false, error: "Manager access required to assign production." }, 403);
    }
    const actorId = request.headers.get("X-User-Id");
    if (request.method === "POST") {
      let body; try { body = await request.json(); } catch { return json({ ok:false, error:"Invalid JSON" }, 400); }
      const shift = body?.shift;
      if (!VALID_SHIFTS.includes(shift)) return json({ ok:false, error:"shift must be one of 1st, 2nd, 3rd" }, 400);
      await db.prepare(
        `INSERT OR IGNORE INTO job_shifts (id, job_id, shift, assigned_by, created_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      ).bind(crypto.randomUUID(), jobId, shift, actorId || null).run();
      await logActivity(db, "assign_shift", "job", jobId, `Assigned ${shift} shift`, { shift }, actorId);
      return json({ ok: true });
    }
    if (request.method === "DELETE") {
      const targetShift = parts[4] || null; // /api/jobs/:id/shifts/:shift
      if (!targetShift) return json({ ok:false, error:"shift required in path" }, 400);
      await db.prepare(`DELETE FROM job_shifts WHERE job_id = ? AND shift = ?`).bind(jobId, targetShift).run();
      await logActivity(db, "unassign_shift", "job", jobId, `Unassigned ${targetShift} shift`, { shift: targetShift }, actorId);
      return json({ ok: true });
    }
  }

  // hb-onhand-01: HB floor stock editor. PUT /api/jobs/:id/hb-on-hand body
  // { pcs: { [part_id]: number }, chunks: number } — only positive integers are stored; an
  // all-empty payload clears the column to NULL. No dedicated permission check here: same
  // /api/jobs -> 'jobs' mapping as every other job edit (session gate enforces PUT -> edit).
  if (jobId && subRoute === "hb-on-hand" && request.method === "PUT") {
    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const jobRow = await db.prepare("SELECT id FROM jobs WHERE id = ?").bind(jobId).first();
    if (!jobRow) return json({ ok: false, error: "Job not found." }, 404);

    const hbLineRows = await db.prepare(
      `SELECT jli.part_id AS part_id
         FROM job_line_items jli
         JOIN parts p ON p.id = jli.part_id
        WHERE jli.job_id = ? AND p.category = 'Holey Board' AND p.height_in > 0`
    ).bind(jobId).all();
    const hbPartIds = new Set((hbLineRows.results || []).map(r => r.part_id));
    if (!hbPartIds.size) return json({ ok: false, error: "Job has no Holey Board line items." }, 400);

    const cleanedPcs = {};
    const rawPcs = (body?.pcs && typeof body.pcs === "object") ? body.pcs : {};
    for (const [partId, rawVal] of Object.entries(rawPcs)) {
      if (!hbPartIds.has(partId)) continue;
      const n = parseInt(rawVal, 10);
      if (Number.isFinite(n) && n > 0) cleanedPcs[partId] = n;
    }
    const rawChunks = parseInt(body?.chunks, 10);
    const cleanedChunks = (Number.isFinite(rawChunks) && rawChunks > 0) ? rawChunks : 0;

    const hasPcs = Object.keys(cleanedPcs).length > 0;
    const onHandJson = (hasPcs || cleanedChunks > 0)
      ? JSON.stringify({ pcs: cleanedPcs, chunks: cleanedChunks })
      : null;

    const actorIdHb = request.headers.get("X-User-Id");
    const nowHb = new Date().toISOString();

    try {
      await db.prepare("UPDATE jobs SET hb_on_hand = ?, updated_at = ? WHERE id = ?")
        .bind(onHandJson, nowHb, jobId).run();

      const job = { id: jobId };
      await computeAndPersistHoleyChunks(db, jobId, job);
      job.hb_on_hand = onHandJson;

      await logActivity(db, 'update', 'job', jobId,
        `Updated HB floor stock — ${Object.keys(cleanedPcs).length} part(s), ${cleanedChunks} chunk(s)`,
        { pcs: cleanedPcs, chunks: cleanedChunks }, actorIdHb
      );

      return json({
        ok: true,
        job: {
          id: job.id,
          hb_on_hand: job.hb_on_hand,
          hb_chunks_required: job.hb_chunks_required,
          hb_chunk_breakdown: job.hb_chunk_breakdown,
        },
      });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // lbz-db-01: manual offload-zone editor. PUT /api/jobs/:id/zones body
  // { enabled, items:[{id, offload_seq, zone_label}] } — toggles jobs.offload_zones_enabled and
  // updates per-line zone fields in one batch. No dedicated permission check here: API_PERMISSION_MAP
  // already maps /api/jobs -> 'jobs' and the session gate enforces PUT -> edit, i.e. the same
  // permission as any other job edit.
  if (jobId && subRoute === "zones" && request.method === "PUT") {
    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const jobRow = await db.prepare("SELECT id FROM jobs WHERE id = ?").bind(jobId).first();
    if (!jobRow) return json({ ok: false, error: "Job not found." }, 404);

    const enabled     = body?.enabled ? 1 : 0;
    const items       = Array.isArray(body?.items) ? body.items : [];
    const actorIdZone = request.headers.get("X-User-Id");
    const nowZ        = new Date().toISOString();

    try {
      const stmts = [
        db.prepare("UPDATE jobs SET offload_zones_enabled = ?, updated_at = ? WHERE id = ?")
          .bind(enabled, nowZ, jobId),
      ];
      for (const it of items) {
        const liId = it?.id ? String(it.id).trim() : null;
        if (!liId) continue;
        const seq   = nullableInt(it.offload_seq);
        const label = it.zone_label ? String(it.zone_label).trim() : null;
        // Scoped to job_id too so a forged line-item id can't write another job's row.
        stmts.push(
          db.prepare("UPDATE job_line_items SET offload_seq = ?, zone_label = ? WHERE id = ? AND job_id = ?")
            .bind(seq, label, liId, jobId)
        );
      }
      await db.batch(stmts);

      await logActivity(db, 'update', 'job', jobId,
        `Updated offload zones — enabled: ${!!enabled}, ${items.length} line item(s)`,
        { enabled: !!enabled, items_updated: items.length }, actorIdZone
      );

      const job    = await db.prepare("SELECT * FROM jobs WHERE id = ?").bind(jobId).first();
      const liRows = await db.prepare("SELECT * FROM job_line_items WHERE job_id = ? ORDER BY sort_order ASC").bind(jobId).all();
      return json({
        ok: true,
        job: { ...job, processes: safeJsonParse(job.processes, []), line_items: liRows.results || [] },
      });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // ── GET /api/jobs/:id ─────────────────────────────────────────────────────
  if (request.method === "GET" && jobId) {
    try {
      const row = await db.prepare("SELECT * FROM jobs WHERE id = ?").bind(jobId).first();
      if (!row) return json({ ok: false, error: "Job not found." }, 404);
      const liResult = await db
        .prepare("SELECT * FROM job_line_items WHERE job_id = ? ORDER BY sort_order ASC")
        .bind(jobId).all();
      return json({
        ok:  true,
        job: {
          ...row,
          processes: safeJsonParse(row.processes, []),
          ship_to_standardized: row.ship_to_standardized ? safeJsonParse(row.ship_to_standardized, null) : null,
          line_items: liResult.results || [],
        },
      });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // ── GET ──────────────────────────────────────────────────────────────────
  if (request.method === "GET") {
    // Cleanup-on-read: auto-archive stale FINISHED jobs (real ship date >14 days old). Pages
    // Advanced Mode has no cron, so this mirrors the saved-loads TTL-on-read pattern to keep
    // active-job counts bounded. Sets archived_at only — never touches status (archive is
    // orthogonal to lifecycle stage). Restricted to jobs that are actually finished: status
    // done/shipped, or a delivered outbound shipment as direct evidence of completion even when
    // jobs.status hasn't caught up (the legacy dock board can advance loading_assignments/
    // shipments without ever writing jobs.status — see Audits/status-write-site-inventory.md L23/L26).
    // A job that's merely not_started/in_production/loading with no delivery evidence is a
    // genuinely open order and must stay visible on the board and both cutting queues.
    // Best-effort — a sweep failure must never break the board. Idempotent via archived_at IS NULL.
    try {
      await db.prepare(
        `UPDATE jobs SET archived_at = ?
         WHERE archived_at IS NULL
           AND ship_date IS NOT NULL AND ship_date <> ''
           AND ship_date < date('now','-14 days')
           AND (
             status IN ('done', 'shipped')
             OR EXISTS (
               SELECT 1 FROM shipments s
               WHERE s.job_id = jobs.id AND s.direction = 'outbound' AND s.status = 'delivered'
             )
           )`
      ).bind(new Date().toISOString()).run();
    } catch (e) {
      console.error("stale-job auto-archive sweep failed:", e);
    }

    const searchParam    = (url.searchParams.get("search") || "").trim();
    const weekParam      = (url.searchParams.get("week")   || "").trim();
    const statusParam    = (url.searchParams.get("status") || "").trim();
    const includeArchived = url.searchParams.get("include_archived") === "1";
    const limitParam     = Math.min(parseInt(url.searchParams.get("limit") || "200", 10), 500);

    let query, binds;

    if (searchParam) {
      const like = `%${searchParam}%`;
      const archiveClause = includeArchived ? "" : " AND j.archived_at IS NULL";
      query = `SELECT ${JOB_LIST_COLS} FROM jobs j WHERE (j.customer LIKE ? OR j.po_number LIKE ? OR j.invoice_number LIKE ?)${archiveClause} ORDER BY j.ship_date DESC LIMIT ${limitParam}`;
      binds = [like, like, like];
    } else if (weekParam) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(weekParam)) {
        return json({ ok: false, error: "Invalid week. Use YYYY-MM-DD (Monday of week)." }, 400);
      }
      const archiveClause = includeArchived ? "" : " AND j.archived_at IS NULL";
      // Monday through Friday of the requested week
      query = `SELECT ${JOB_LIST_COLS} FROM jobs j WHERE j.ship_date >= ? AND j.ship_date <= date(?, '+4 days')${archiveClause} ORDER BY j.ship_date ASC, j.created_at ASC LIMIT ${limitParam}`;
      binds = [weekParam, weekParam];
    } else if (statusParam) {
      const statuses = statusParam.split(",").map(s => s.trim()).filter(Boolean);
      const valid    = ["not_started", "in_production", "done", "loading", "shipped"];
      for (const s of statuses) {
        if (!valid.includes(s)) return json({ ok: false, error: `Invalid status: ${s}` }, 400);
      }
      const placeholders = statuses.map(() => "?").join(",");
      const archiveClause = includeArchived ? "" : " AND j.archived_at IS NULL";
      query = `SELECT ${JOB_LIST_COLS} FROM jobs j WHERE j.status IN (${placeholders})${archiveClause} ORDER BY j.ship_date ASC, j.created_at ASC LIMIT ${limitParam}`;
      binds = statuses;
    } else if (includeArchived && !searchParam && !weekParam && !statusParam) {
      // All jobs including archived — for reports
      query = `SELECT ${JOB_LIST_COLS} FROM jobs j ORDER BY j.ship_date DESC LIMIT ${limitParam}`;
      binds = [];
    } else {
      // Default: all active + shipped in last 7 days, excluding archived unless requested
      const archiveClause = includeArchived ? "" : " AND j.archived_at IS NULL";
      query = `SELECT ${JOB_LIST_COLS} FROM jobs j WHERE (j.status != 'shipped' OR (j.status = 'shipped' AND j.ship_date >= date('now', '-7 days')))${archiveClause} ORDER BY j.ship_date ASC, j.created_at ASC LIMIT ${limitParam}`;
      binds = [];
    }

    try {
      const jobsResult = binds.length
        ? await db.prepare(query).bind(...binds).all()
        : await db.prepare(query).all();

      const jobs = jobsResult.results || [];

      // Batch-fetch line items for all returned jobs.
      // D1 caps bound parameters per statement, so chunk the id list. A single
      // IN (?, ?, …) with one ? per job 500'd ("too many SQL variables") once
      // the job count grew past the cap.
      const lineItemsMap = {};
      if (jobs.length > 0) {
        const ids = jobs.map(j => j.id);
        const CHUNK = 90;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const ph    = slice.map(() => "?").join(",");
          const liResult = await db
            .prepare(`SELECT * FROM job_line_items WHERE job_id IN (${ph}) ORDER BY job_id, sort_order ASC`)
            .bind(...slice)
            .all();
          for (const item of (liResult.results || [])) {
            if (!lineItemsMap[item.job_id]) lineItemsMap[item.job_id] = [];
            lineItemsMap[item.job_id].push(item);
          }
        }
      }

      // P333: attach assignees to each job (chunked for D1 param ceiling)
      const assigneesMap = {};
      if (jobs.length > 0) {
        const ids = jobs.map(j => j.id);
        const CHUNK = 90;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const ph    = slice.map(() => "?").join(",");
          const ar = await db.prepare(
            `SELECT ja.job_id, ja.user_id, u.display_name AS name, u.shift AS shift
               FROM job_assignments ja JOIN users u ON u.id = ja.user_id
              WHERE ja.job_id IN (${ph})`
          ).bind(...slice).all();
          for (const a of (ar.results || [])) {
            if (!assigneesMap[a.job_id]) assigneesMap[a.job_id] = [];
            assigneesMap[a.job_id].push({ user_id: a.user_id, name: a.name, shift: a.shift });
          }
        }
      }

      // sched-shifts-02: per-job cutting_lines counts → cutting_complete flag (chunked).
      // Rule mirrors isCuttingComplete() in cutting-pilot/src/lib/schedule-status.ts — keep in sync.
      const cutCounts = {};
      if (jobs.length > 0) {
        const ids = jobs.map(j => j.id);
        const CHUNK = 90;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const ph    = slice.map(() => "?").join(",");
          const cr = await db.prepare(
            `SELECT job_id, COUNT(*) AS n, SUM(line_status = 'complete') AS complete
               FROM cutting_lines WHERE job_id IN (${ph}) GROUP BY job_id`
          ).bind(...slice).all();
          for (const c of (cr.results || [])) {
            cutCounts[c.job_id] = { n: Number(c.n) || 0, complete: Number(c.complete) || 0 };
          }
        }
      }
      const isCuttingComplete = (job) => {
        if (job.status === "done" || job.status === "shipped" || job.status === "archived") return true;
        const c = cutCounts[job.id];
        if (c && c.n > 0) return c.complete === c.n;
        return job.status === "loading"; // no cutting work
      };

      // P356: attach assigned shifts to each job (chunked for D1 param ceiling)
      const shiftsMap = {};
      if (jobs.length > 0) {
        const ids = jobs.map(j => j.id);
        const CHUNK = 90;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const ph    = slice.map(() => "?").join(",");
          const sr = await db.prepare(
            `SELECT job_id, shift FROM job_shifts WHERE job_id IN (${ph})`
          ).bind(...slice).all();
          for (const s of (sr.results || [])) {
            if (!shiftsMap[s.job_id]) shiftsMap[s.job_id] = [];
            shiftsMap[s.job_id].push(s.shift);
          }
        }
      }

      const enriched = jobs.map(job => ({
        ...job,
        processes:  safeJsonParse(job.processes, []),
        line_items: lineItemsMap[job.id] || [],
        assignees:  assigneesMap[job.id] || [],
        shifts:     shiftsMap[job.id] || [],
        cutting_complete: isCuttingComplete(job),
      }));

      return json({ ok: true, jobs: enriched });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // ── POST ─────────────────────────────────────────────────────────────────
  if (request.method === "POST") {
    if (!canJobAction(request, "jobs.create")) {
      return json({ ok: false, error: "Creating jobs requires Job Board — Create jobs." }, 403);
    }
    let payload;
    try { payload = await request.json(); }
    catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const customer = String(payload.customer || "").trim();
    if (!customer) return json({ ok: false, error: "Customer is required." }, 400);

    const ship_date = String(payload.ship_date || "").trim();
    if (ship_date && !/^\d{4}-\d{2}-\d{2}$/.test(ship_date)) {
      return json({ ok: false, error: "Invalid ship_date. Use YYYY-MM-DD." }, 400);
    }

    const validStatuses = ["not_started", "in_production", "done", "loading", "shipped"];
    const status = String(payload.status || "not_started").trim();
    if (!validStatuses.includes(status)) return json({ ok: false, error: "Invalid status." }, 400);

    const validPriorities = ["normal", "rush"];
    const priority = String(payload.priority || "normal").trim();
    if (!validPriorities.includes(priority)) return json({ ok: false, error: "Invalid priority." }, 400);

    // ord-line-01: every new order needs Main Line or Blue Line.
    if (!hasProductionLine(payload.processes)) {
      return json({ ok: false, code: "line_required", error: LINE_REQUIRED_MESSAGE }, 400);
    }

    const id  = crypto.randomUUID();
    const now = new Date().toISOString();

    const po_number            = String(payload.po_number            || "").trim();
    const invoice_number       = String(payload.invoice_number       || "").trim();
    const ship_day             = String(payload.ship_day             || "").trim();
    const location             = String(payload.location             || "").trim();
    const delivery_time        = String(payload.delivery_time        || "").trim();
    const method               = String(payload.method               || "").trim();
    const carrier              = String(payload.carrier              || "").trim();
    const scrap_pickup         = String(payload.scrap_pickup         || "").trim();
    const sales_lead           = String(payload.sales_lead           || "").trim();
    const bol_info             = String(payload.bol_info             || "").trim();
    const payment_info         = String(payload.payment_info         || "").trim();
    const notes                = String(payload.notes                || "").trim();
    const cutting_instructions = String(payload.cutting_instructions || "").trim();
    const packing_instructions = String(payload.packing_instructions || "").trim();
    const contact_name         = String(payload.contact_name         || "").trim();
    const contact_phone        = String(payload.contact_phone        || "").trim();
    const ship_to_company      = String(payload.ship_to_company      || "").trim();
    const ship_to_attention    = String(payload.ship_to_attention    || "").trim();
    const ship_to_street       = String(payload.ship_to_street       || "").trim();
    const ship_to_street2      = String(payload.ship_to_street2      || "").trim();
    const ship_to_city         = String(payload.ship_to_city         || "").trim();
    const ship_to_state        = String(payload.ship_to_state        || "").trim();
    const ship_to_zip          = String(payload.ship_to_zip          || "").trim();
    const ship_to_verified     = String(payload.ship_to_verified     || "unverified").trim();
    const ship_to_standardized = payload.ship_to_standardized
      ? JSON.stringify(payload.ship_to_standardized) : null;
    const ship_to_verified_at  = payload.ship_to_verified_at ? String(payload.ship_to_verified_at) : null;
    const load_count           = Number.isFinite(Number(payload.load_count)) ? Number(payload.load_count) : 1;
    const total_bdft           = Number.isFinite(Number(payload.total_bdft)) ? Number(payload.total_bdft) : 0;
    const confirmed_to_ship    = payload.confirmed_to_ship ? 1 : 0;
    const offload_zones_enabled = payload.offload_zones_enabled ? 1 : 0;
    const processes            = Array.isArray(payload.processes) ? JSON.stringify(payload.processes) : '[]';

    // Packing slip fields (optional — present when job is created from an uploaded PDF)
    const packing_slip_filename = String(payload.packing_slip_filename || "").trim();
    const packing_slip_invoice  = String(payload.packing_slip_invoice  || "").trim();
    const source = ["manual", "packing_slip"].includes(String(payload.source || "").trim())
      ? String(payload.source).trim() : "manual";

    // Upload packing slip to R2 if present; on failure keep base64 in D1 so the slip isn't lost
    let packing_slip_pdf  = payload.packing_slip_pdf ? String(payload.packing_slip_pdf) : null;
    let packing_slip_key  = null;
    if (packing_slip_pdf) {
      try {
        const slipBytes = Uint8Array.from(atob(packing_slip_pdf), c => c.charCodeAt(0));
        const slipKey = `packing-slips/${id}.pdf`;
        await env.BOL_PHOTOS.put(slipKey, slipBytes, { httpMetadata: { contentType: 'application/pdf' } });
        packing_slip_key = slipKey;
        packing_slip_pdf = null; // cleared from D1 now that it's on R2
      } catch (e) {
        console.error('Packing slip R2 upload failed — keeping in D1:', String(e?.message || e));
        // packing_slip_pdf remains set; packing_slip_key stays null
      }
    }

    // Reject duplicate invoice numbers (also guards future QB auto-intake webhook re-fires).
    // Checks ALL jobs regardless of archived_at: the cleanup-on-read sweep (below, on GET)
    // auto-archives routine finished jobs after 14 days, which used to make this guard blind to
    // re-uploads of already-shipped invoices (P446 — 12 duplicate jobs created from re-scanned
    // packing slips for invoices archived weeks earlier). A genuinely cancelled/archived job that
    // needs redoing should be restored, not silently duplicated under the same invoice number.
    if (invoice_number) {
      const dupe = await db.prepare(
        "SELECT id FROM jobs WHERE invoice_number = ? LIMIT 1"
      ).bind(invoice_number).first();
      if (dupe) {
        return json({ ok: false, error: `A job with invoice # ${invoice_number} already exists.`, code: 'duplicate_invoice' }, 409);
      }
    }

    try {
      await db.prepare(`
        INSERT INTO jobs (
          id, status, customer, po_number, invoice_number, ship_date, ship_day,
          location, delivery_time, method, carrier, load_count, total_bdft,
          scrap_pickup, sales_lead, bol_info, payment_info, notes,
          cutting_instructions, packing_instructions, contact_name, contact_phone,
          priority, confirmed_to_ship, processes, created_at, updated_at,
          packing_slip_key, packing_slip_pdf, packing_slip_filename, packing_slip_invoice, source,
          ship_to_company, ship_to_attention, ship_to_street, ship_to_street2,
          ship_to_city, ship_to_state, ship_to_zip,
          ship_to_verified, ship_to_standardized, ship_to_verified_at, trailer_group_id,
          offload_zones_enabled
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).bind(
        id, status, customer, po_number, invoice_number, ship_date, ship_day,
        location, delivery_time, method, carrier, load_count, total_bdft,
        scrap_pickup, sales_lead, bol_info, payment_info, notes,
        cutting_instructions, packing_instructions, contact_name, contact_phone,
        priority, confirmed_to_ship, processes, now, now,
        packing_slip_key, packing_slip_pdf, packing_slip_filename, packing_slip_invoice, source,
        ship_to_company, ship_to_attention, ship_to_street, ship_to_street2,
        ship_to_city, ship_to_state, ship_to_zip,
        ship_to_verified, ship_to_standardized, ship_to_verified_at, null,
        offload_zones_enabled,
      ).run();

      // Insert line items
      const lineItems = Array.isArray(payload.line_items) ? payload.line_items : [];
      for (let i = 0; i < lineItems.length; i++) {
        const li = lineItems[i];
        await db.prepare(`
          INSERT INTO job_line_items (id, job_id, part_id, part_number, description, quantity, dimensions, density, sort_order, offload_seq, zone_label, zone_bdft)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        `).bind(
          crypto.randomUUID(), id,
          li.part_id ? String(li.part_id).trim() : null,
          String(li.part_number || "").trim(),
          String(li.description || "").trim(),
          Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : 0,
          String(li.dimensions  || "").trim(),
          li.density ? String(li.density).trim() : null,
          i,
          nullableInt(li.offload_seq),
          li.zone_label ? String(li.zone_label).trim() : null,
          nullableInt(li.zone_bdft),
        ).run();
      }

      // Auto-create outbound shipment
      try {
        const shipmentId = crypto.randomUUID();
        await db.prepare(`
          INSERT INTO shipments
            (id, direction, job_id, customer, carrier, method, bol_number, origin,
             destination, ship_date, status, total_bdft, load_count,
             weight_lbs, bead_type, notes, trailer_number, delivery_time, scrap_pickup)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          shipmentId, 'outbound', id,
          customer,
          carrier || '',
          method  || '',
          '',
          'XPanda Foam',
          location || '',
          ship_date || '',
          'not_started',
          total_bdft,
          load_count,
          0,
          '',
          '',
          '',
          delivery_time,
          scrap_pickup,
        ).run();
      } catch (e) {
        console.error('Auto-shipment creation failed:', String(e?.message || e));
      }

      // Auto-create loading assignment (customer pickup jobs skip the bay queue)
      if ((method || '').toLowerCase() !== 'customer pickup') {
        try {
          const loadCount = Math.max(load_count || 1, 1);
          const now2 = new Date().toISOString();
          for (let n = 1; n <= loadCount; n++) {
            const laId = crypto.randomUUID();
            await db.prepare(`
              INSERT INTO loading_assignments (id, job_id, bay_id, trailer_number, loading_status, assigned_by, notes, load_number, created_at, updated_at)
              VALUES (?, ?, NULL, '', 'awaiting', NULL, '', ?, ?, ?)
            `).bind(laId, id, n, now2, now2).run();
          }
        } catch (e) {
          console.error('Auto-create loading assignment on job create failed:', String(e?.message || e));
        }
      }

      const job    = await db.prepare("SELECT * FROM jobs WHERE id = ?").bind(id).first();
      const liRows = await db.prepare("SELECT * FROM job_line_items WHERE job_id = ? ORDER BY sort_order ASC").bind(id).all();

      await logActivity(db, 'create', 'job', id,
        `Created job "${customer}" — ${lineItems.length} line items`,
        { customer, status, po_number, line_items_count: lineItems.length }
      );
      await computeAndPersistHoleyChunks(db, id, job);
      return json({ ok: true, message: "Job created.", job: { ...job, has_shipment: true, processes: safeJsonParse(job.processes, []), line_items: liRows.results || [] } }, 201);
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // ── PUT ──────────────────────────────────────────────────────────────────
  if (request.method === "PUT") {
    let payload;
    try { payload = await request.json(); }
    catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const id = String(payload.id || "").trim();
    if (!id) return json({ ok: false, error: "id is required." }, 400);

    const existing = await db.prepare(
      // chg-01: ship-to, load_count, invoice_number, customer added for the change-warning diff.
      `SELECT id, status, ship_date, archived_at, trailer_group_id, carrier,
              ship_to_company, ship_to_attention, ship_to_street, ship_to_street2, ship_to_city, ship_to_state, ship_to_zip,
              load_count, invoice_number, customer
         FROM jobs WHERE id = ?`
    ).bind(id).first();
    if (!existing) return json({ ok: false, error: "Job not found." }, 404);
    // admin-07 — only when the value actually changes (full-form saves resend unchanged status).
    if ("status" in payload && String(payload.status).trim() !== String(existing.status || "")
        && !canJobAction(request, "jobs.status")) {
      return json({ ok: false, error: "Changing job status requires Job Board — Change job status." }, 403);
    }
    if ("archived_at" in payload && Boolean(payload.archived_at) !== Boolean(existing.archived_at)
        && !canJobAction(request, "jobs.archive")) {
      return json({ ok: false, error: "Archiving jobs requires Job Board — Archive / delete jobs." }, 403);
    }

    // Linked jobs must share a ship_date (see trailer_group_id block below). Changing ship_date
    // on a linked job is rejected rather than silently applied to the whole group — a group-wide
    // cascade from a single-job field edit is a bigger surprise than asking the user to unlink
    // first. Allowed when the same payload also unlinks the job (trailer_group_id: null).
    if ("ship_date" in payload && existing.trailer_group_id) {
      const willUnlink = ("trailer_group_id" in payload) && !payload.trailer_group_id;
      if (!willUnlink) {
        const newShipDate = String(payload.ship_date || "").trim();
        const curShipDate = String(existing.ship_date || "").trim();
        if (newShipDate !== curShipDate) {
          return json({
            ok: false,
            error: "This job is linked to a trailer group — unlink it before changing the ship date.",
            code: 'linked_ship_date_locked',
          }, 409);
        }
      }
    }

    const sets  = [];
    const binds = [];

    if ("status" in payload) {
      const v = String(payload.status).trim();
      // 'archived' is intentionally not a settable status here — archiving is orthogonal to
      // lifecycle status (see archived_at below). Legacy rows may still carry status='archived'
      // as a finite, unrecoverable-prior-value sentinel (see DB_Migrations/jobs-archived-at.sql).
      if (!["not_started", "in_production", "done", "loading", "shipped"].includes(v))
        return json({ ok: false, error: "Invalid status." }, 400);
      sets.push("status = ?"); binds.push(v);
    }

    // Archive/unarchive: set/clear archived_at only, never status. A job's real lifecycle status
    // survives being filed away and is restored exactly as it was on unarchive.
    if ("archived_at" in payload) {
      const v = payload.archived_at ? String(payload.archived_at) : null;
      sets.push("archived_at = ?"); binds.push(v);
    }

    // Link/unlink to a trailer_group_id. trailer_group_id is a self-grouping id: N jobs share
    // one value, NULL = unlinked. It is NOT bols.bol_group_id (that's the inverse relation — one
    // job across several trailers/BOLs). No dedicated /link /unlink routes — this PUT is the one
    // entry point, reused per prompt 2/3's "your call" allowance, since linking needs the same
    // "job not found" / "id required" preamble this handler already has.
    //
    // The payload value is always the id of the job you want to join — never a raw group id you
    // have to look up yourself. The server resolves what that actually means:
    //   - target already grouped  -> join target's real group (target's row is untouched)
    //   - target unlinked         -> form a brand-new group anchored on the target's own id
    //                                (a follow-up UPDATE self-assigns that to the target's row)
    //   - both already grouped, in DIFFERENT groups -> rejected (409 group_conflict); a grouped
    //     job's picker only offers unlinked jobs, so this only fires on a stale/racing client.
    //   - the link would add a job to a group already at MAX_TRAILER_GROUP_JOBS -> rejected (409
    //     group_full, jb-16); groups already over the cap are left alone, only adding is blocked.
    // Unlinking clears this job's own value; if that leaves exactly one other job holding the old
    // group id, that job is cleared too in the same batch — a group of one is meaningless.
    //
    // stops-01: a stop (jobs.trailer_stop) only means something inside the group it was set in, so
    // every membership change clears it — on the job, the linked target, and the auto-cleared last
    // member — and clears the copy on each of those jobs' BOLs (bols.trailer_stop) in the same batch.
    let unlinkedFromGroupId = null;
    let linkTargetUpdate    = null;
    const clearStopJobIds   = [];
    if ("trailer_group_id" in payload) {
      const raw = payload.trailer_group_id;
      const targetJobId = raw ? String(raw).trim() : null;

      if (targetJobId === null) {
        if (existing.trailer_group_id) {
          unlinkedFromGroupId = existing.trailer_group_id;
          sets.push("trailer_group_id = ?"); binds.push(null);
          sets.push("trailer_stop = NULL");
          clearStopJobIds.push(id);
        }
        // else: already unlinked — no-op.
      } else {
        if (targetJobId === id) {
          return json({ ok: false, error: "A job cannot be linked to itself." }, 400);
        }
        if (existing.archived_at) {
          return json({ ok: false, error: "Archived jobs cannot be linked to a trailer group.", code: 'job_archived' }, 409);
        }

        const target = await db.prepare(
          "SELECT id, ship_date, archived_at, trailer_group_id FROM jobs WHERE id = ?"
        ).bind(targetJobId).first();
        if (!target) return json({ ok: false, error: "Target job not found.", code: 'target_not_found' }, 404);
        if (target.archived_at) {
          return json({ ok: false, error: "Archived jobs cannot be linked to a trailer group.", code: 'job_archived' }, 409);
        }
        if (existing.trailer_group_id && target.trailer_group_id && existing.trailer_group_id !== target.trailer_group_id) {
          return json({ ok: false, error: "Both jobs are already in different trailer groups — unlink one first.", code: 'group_conflict' }, 409);
        }

        const ourShipDate   = String(payload.ship_date ?? existing.ship_date ?? '').trim();
        const theirShipDate = String(target.ship_date || '').trim();
        if (ourShipDate !== theirShipDate) {
          return json({
            ok: false,
            error: `Cannot link: ship dates differ (this job ships ${ourShipDate || 'unset'}, target ships ${theirShipDate || 'unset'}).`,
            code: 'ship_date_mismatch',
          }, 409);
        }

        // jb-16: a link adds a member whenever the two jobs aren't already in the same group — this
        // job joining the target's group, or an unlinked target being pulled into this job's group.
        const joinGroupId = target.trailer_group_id || existing.trailer_group_id;
        if (joinGroupId && existing.trailer_group_id !== target.trailer_group_id) {
          const groupSize = await db.prepare(
            "SELECT COUNT(*) AS n FROM jobs WHERE trailer_group_id = ?"
          ).bind(joinGroupId).first();
          if ((groupSize?.n ?? 0) >= MAX_TRAILER_GROUP_JOBS) {
            return json({ ok: false, error: "This trailer group already has 4 stops — that's the maximum.", code: 'group_full' }, 409);
          }
        }

        const resolvedGroupId = target.trailer_group_id || existing.trailer_group_id || targetJobId;
        sets.push("trailer_group_id = ?"); binds.push(resolvedGroupId);
        if (resolvedGroupId !== existing.trailer_group_id) {
          sets.push("trailer_stop = NULL");
          clearStopJobIds.push(id);
        }
        if (target.trailer_group_id !== resolvedGroupId) {
          linkTargetUpdate = { id: targetJobId, groupId: resolvedGroupId };
          clearStopJobIds.push(targetJobId);
        }
      }
    }

    if ("priority" in payload) {
      const v = String(payload.priority).trim();
      if (!["normal", "rush"].includes(v))
        return json({ ok: false, error: "Invalid priority." }, 400);
      sets.push("priority = ?"); binds.push(v);
    }

    if ("priority_level" in payload) {
      const n = Number(payload.priority_level);
      if (!Number.isInteger(n) || n < 0 || n > 3)
        return json({ ok: false, error: "Invalid priority level." }, 400);
      sets.push("priority_level = ?"); binds.push(n);
    }

    const textFields = [
      "customer", "po_number", "invoice_number", "ship_date", "ship_day",
      "location", "delivery_time", "method", "carrier", "scrap_pickup",
      "sales_lead", "bol_info", "payment_info", "notes",
      "cutting_instructions", "packing_instructions", "contact_name", "contact_phone",
      "packing_slip_filename", "packing_slip_invoice",
      "ship_to_company", "ship_to_attention", "ship_to_street", "ship_to_street2",
      "ship_to_city", "ship_to_state", "ship_to_zip",
      "ship_to_verified", "ship_to_verified_at",
    ];
    for (const f of textFields) {
      if (f in payload) { sets.push(`${f} = ?`); binds.push(String(payload[f] || "").trim()); }
    }

    if ("ship_to_standardized" in payload) {
      const v = payload.ship_to_standardized ? JSON.stringify(payload.ship_to_standardized) : null;
      sets.push("ship_to_standardized = ?"); binds.push(v);
    }

    if ("load_count"        in payload) { sets.push("load_count = ?");        binds.push(Number.isFinite(Number(payload.load_count)) ? Number(payload.load_count) : 1); }
    if ("total_bdft"        in payload) { sets.push("total_bdft = ?");        binds.push(Number.isFinite(Number(payload.total_bdft)) ? Number(payload.total_bdft) : 0); }
    if ("confirmed_to_ship" in payload) { sets.push("confirmed_to_ship = ?"); binds.push(payload.confirmed_to_ship ? 1 : 0); }
    if ("offload_zones_enabled" in payload) { sets.push("offload_zones_enabled = ?"); binds.push(payload.offload_zones_enabled ? 1 : 0); }
    if ("processes" in payload) {
      // ord-line-01: a live job (not archived, not shipped) must keep Main Line or Blue Line.
      // Shipped/archived jobs are exempt so old records can still be cleaned up.
      if (!existing.archived_at && existing.status !== "shipped" && !hasProductionLine(payload.processes)) {
        return json({ ok: false, code: "line_required", error: LINE_REQUIRED_MESSAGE }, 400);
      }
      const v = Array.isArray(payload.processes) ? JSON.stringify(payload.processes) : '[]';
      sets.push("processes = ?"); binds.push(v);
    }
    if ("source" in payload) {
      const v = String(payload.source).trim();
      if (!["manual", "packing_slip"].includes(v))
        return json({ ok: false, error: "Invalid source." }, 400);
      sets.push("source = ?"); binds.push(v);
    }
    // packing_slip_pdf: try R2 upload; fall back to D1 base64 if R2 fails; null to clear
    if ("packing_slip_pdf" in payload) {
      if (payload.packing_slip_pdf) {
        let uploadedKey = null;
        try {
          const slipBytes = Uint8Array.from(atob(String(payload.packing_slip_pdf)), c => c.charCodeAt(0));
          const slipKey = `packing-slips/${id}.pdf`;
          await env.BOL_PHOTOS.put(slipKey, slipBytes, { httpMetadata: { contentType: 'application/pdf' } });
          uploadedKey = slipKey;
        } catch (e) {
          console.error('Packing slip R2 upload failed on PUT — keeping in D1:', String(e?.message || e));
        }
        if (uploadedKey) {
          sets.push("packing_slip_key = ?"); binds.push(uploadedKey);
          sets.push("packing_slip_pdf = ?"); binds.push(null);
        } else {
          sets.push("packing_slip_pdf = ?"); binds.push(String(payload.packing_slip_pdf));
        }
      } else {
        // Explicit clear
        sets.push("packing_slip_pdf = ?"); binds.push(null);
        sets.push("packing_slip_key = ?"); binds.push(null);
      }
    }

    sets.push("updated_at = ?");
    binds.push(new Date().toISOString());
    binds.push(id); // WHERE clause value

    let beforeLines = null; // chg-01: pre-save lines (null = lines not in the payload / pre-read failed)
    try {
      const mainUpdate = db.prepare(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).bind(...binds);
      const nowTG = new Date().toISOString();

      const groupStmts = [mainUpdate];
      if (linkTargetUpdate) {
        // Atomic with the main row: the target job must land on the same resolved group id.
        // stops-01: it joins with its stop cleared.
        groupStmts.push(
          db.prepare("UPDATE jobs SET trailer_group_id = ?, trailer_stop = NULL, updated_at = ? WHERE id = ?")
            .bind(linkTargetUpdate.groupId, nowTG, linkTargetUpdate.id)
        );
      } else if (unlinkedFromGroupId) {
        const remaining = await db.prepare(
          "SELECT id FROM jobs WHERE trailer_group_id = ? AND id != ?"
        ).bind(unlinkedFromGroupId, id).all();
        const remainingRows = remaining.results || [];
        if (remainingRows.length === 1) {
          // Never leave a group of one — clear the last remaining member atomically too
          // (stops-01: its stop clears with its group id).
          groupStmts.push(
            db.prepare("UPDATE jobs SET trailer_group_id = NULL, trailer_stop = NULL, updated_at = ? WHERE id = ?")
              .bind(nowTG, remainingRows[0].id)
          );
          clearStopJobIds.push(remainingRows[0].id);
        }
      }
      // stops-01: keep bols.trailer_stop equal to its job's — same batch as the jobs writes.
      for (const jid of clearStopJobIds) {
        groupStmts.push(db.prepare("UPDATE bols SET trailer_stop = NULL WHERE job_id = ?").bind(jid));
      }
      if (groupStmts.length > 1) {
        await db.batch(groupStmts);
      } else {
        await mainUpdate.run();
      }

      // Replace line items if provided — cutting-ids-01: diff against existing rows so ids (and
      // the cutting_line_progress keyed to them) survive the save. Same value normalization as before.
      if (Array.isArray(payload.line_items)) {
        const rows = payload.line_items.map((li) => ({
          id:          li?.id ? String(li.id) : null,
          part_id:     li.part_id ? String(li.part_id).trim() : null,
          part_number: String(li.part_number || "").trim(),
          description: String(li.description || "").trim(),
          quantity:    Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : 0,
          dimensions:  String(li.dimensions  || "").trim(),
          density:     li.density ? String(li.density).trim() : null,
          offload_seq: nullableInt(li.offload_seq),
          zone_label:  li.zone_label ? String(li.zone_label).trim() : null,
          zone_bdft:   nullableInt(li.zone_bdft),
        }));
        // chg-01: lines as stored before this save, for the change-warning diff (best-effort).
        try { beforeLines = await readLineSnaps(db, id); }
        catch (e) { console.error('change-alerts: line pre-read failed:', String(e?.message || e)); }
        const liStmts = await replaceLineItemsPreservingIds(db, id, rows);
        if (liStmts.length) await db.batch(liStmts);
      }

      // Reconcile loading_assignments to the new load_count (only when load_count changed).
      if ("load_count" in payload) {
        try {
          const reconRow = await db.prepare("SELECT load_count, method FROM jobs WHERE id = ?").bind(id).first();
          const isPickup = (reconRow?.method || '').toLowerCase() === 'customer pickup';
          if (reconRow && !isPickup) {
            const target  = Math.max(Number(reconRow.load_count) || 1, 1);
            const curRow  = await db.prepare(
              "SELECT COUNT(*) AS cnt FROM loading_assignments WHERE job_id = ?"
            ).bind(id).first();
            const current = Number(curRow?.cnt || 0);

            if (target > current) {
              const nowR = new Date().toISOString();
              for (let n = current + 1; n <= target; n++) {
                await db.prepare(`
                  INSERT INTO loading_assignments (id, job_id, bay_id, trailer_number, loading_status, assigned_by, notes, load_number, created_at, updated_at)
                  VALUES (?, ?, NULL, '', 'awaiting', NULL, '', ?, ?, ?)
                `).bind(crypto.randomUUID(), id, n, nowR, nowR).run();
              }
            } else if (target < current) {
              // Drop only surplus, safe cards: unbayed, untrailered, awaiting, no photos.
              const surplus = current - target;
              const safe = await db.prepare(`
                SELECT la.id FROM loading_assignments la
                 WHERE la.job_id = ?
                   AND la.loading_status = 'awaiting'
                   AND la.bay_id IS NULL
                   AND COALESCE(la.trailer_number, '') = ''
                   AND NOT EXISTS (SELECT 1 FROM loading_photos lp WHERE lp.assignment_id = la.id)
                 ORDER BY la.load_number DESC, la.created_at DESC
                 LIMIT ?
              `).bind(id, surplus).all();
              for (const r of (safe?.results || [])) {
                await db.prepare("DELETE FROM loading_assignments WHERE id = ?").bind(r.id).run();
              }
            }
          }
        } catch (e) {
          console.error('Load count reconcile failed:', String(e?.message || e));
        }
      }

      // P422 — Forward-only pill→status advance. Replaces the retired syncJobFromSteps
      // (QC Cleanup-13) that used to move jobs.status from the Job Board's cutting pills.
      // Sources jobs.processes DIRECTLY — no cutting_steps. Runs only on a PURE pill update
      // (processes present, no explicit status in payload = the toggleProcessPill path), so it
      // never fights an operator's explicit status pick or the P354 → not_started reset below.
      // Guards mirror the v2 signal (status IN not_started/in_production, forward-only) so the two
      // paths are idempotent and never double-advance or downgrade.
      // P422 follow-up — also mirrors the status onto the linked shipment (see the "Sync job
      // status to linked shipment" block below), since that block only fires off payload.status
      // and a pure pill update never carries one; without this the logistics board (which renders
      // shipments.status) stayed frozen even after jobs.status advanced correctly.
      if ("processes" in payload && !("status" in payload)) {
        try {
          const procs = Array.isArray(payload.processes)
            ? payload.processes.filter(p => p && p.name)
            : [];
          if (procs.length > 0) {
            const cur = await db.prepare("SELECT status FROM jobs WHERE id = ?").bind(id).first();
            const s = cur?.status;
            if (s === 'not_started' || s === 'in_production') {
              const target = procs.every(p => !!p.completed) ? 'done' : 'in_production';
              if (target !== s) {
                await db.prepare("UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?")
                  .bind(target, new Date().toISOString(), id).run();
                await logActivity(
                  db, 'update', 'job', id,
                  `Status ${s} → ${target} from cutting process pills`,
                  { from: s, to: target, trigger: 'process_pills' }, null
                );
                // Mirror the "Sync job status to linked shipment" block further down this handler
                // (which only fires off payload.status and therefore never sees this pill-driven
                // change) — otherwise the logistics board, which renders shipments.status, stays
                // stale even though jobs.status advanced correctly.
                const P422_JOB_TO_SHIPMENT_STATUS = {
                  not_started: 'not_started', in_production: 'in_production', done: 'ready_to_ship',
                };
                const mappedShipmentStatus = P422_JOB_TO_SHIPMENT_STATUS[target];
                if (mappedShipmentStatus) {
                  const shipment = await db.prepare(
                    "SELECT id FROM shipments WHERE job_id = ? AND direction = 'outbound' LIMIT 1"
                  ).bind(id).first();
                  if (shipment) {
                    await db.prepare(
                      "UPDATE shipments SET status = ?, updated_at = datetime('now') WHERE id = ?"
                    ).bind(mappedShipmentStatus, shipment.id).run();
                  }
                }
              }
            }
          }
        } catch (e) {
          console.error('P422 pill→status advance failed on PUT:', String(e?.message || e));
        }
      }

      // P354 — v2 cutting reset on the explicit `→ not_started` transition (backward-only; the
      // v2 board signals one-directional done→jobs.status, so forcing a job back to not_started
      // otherwise leaves the v2 board stale). Full reset (Steve's decision, not shallow): closes
      // open sessions, resets lines, AND clears per-item completions so the derived qty_done
      // (P351) truly reads 0 rather than showing stale completed-piece counts on a "not started"
      // line. Best-effort — a reset failure must never fail the job PUT. Separate, clearly-labeled
      // block, independent of the v1 model (QC Cleanup-13 retired the legacy cutting_steps
      // reconcile/pill-sync that used to live above this).
      // Guard is a real transition, not just "the payload happened to carry not_started" — the
      // job-edit modal's save resends payload.status = f-status.value on EVERY save whenever the
      // status-section is visible (any not_started/in_production/done job), so gating on
      // payload.status alone would wipe live cutting progress on unrelated field edits (e.g.
      // notes) to an already-not_started job.
      if (existing.status !== 'not_started' && payload.status === 'not_started') {
        try {
          await db.batch([
            db.prepare(
              "UPDATE cutting_sessions SET status='closed', ended_at=datetime('now') WHERE job_id=? AND status='open'"
            ).bind(id),
            db.prepare(
              "UPDATE cutting_lines SET line_status='not_started', qty_done=0, updated_at=datetime('now') WHERE job_id=?"
            ).bind(id),
            db.prepare(
              "UPDATE cutting_line_progress SET completed=0, completed_qty=0, updated_at=datetime('now') WHERE job_id=?"
            ).bind(id),
          ]);
          await logActivity(db, 'cutting_reset', 'job', id,
            `Job reset to Not Started — v2 cutting progress cleared`,
            { trigger: 'status_to_not_started' }
          );
        } catch (e) {
          console.error('v2 cutting reset failed on PUT:', String(e?.message || e));
        }
      }

      const job    = await db.prepare("SELECT * FROM jobs WHERE id = ?").bind(id).first();
      const liRows = await db.prepare("SELECT * FROM job_line_items WHERE job_id = ? ORDER BY sort_order ASC").bind(id).all();

      // chg-01: change warnings — mirrors cutting-pilot's orders PUT (lib/changeAlerts.js). Diffs the
      // pre-save job row + lines against the rows just re-read, so values are exactly as stored, and
      // on-schedule uses the saved status/archived_at. Best-effort: never throws, never fails the save.
      await recordOrderChangeAlerts(db, {
        jobId: id,
        job,
        source: 'legacy_jobs',
        createdBy: request.headers.get('X-User-Id') || null,
        beforeLines,
        afterLines: beforeLines ? (liRows.results || []) : null,
        shipping: job ? { before: existing, after: job } : null,
      });

      // Sync job status to linked shipment
      if (payload.status) {
        const JOB_TO_SHIPMENT_STATUS = {
          not_started:  'not_started',
          in_production: 'in_production',
          done:         'ready_to_ship',
        };
        const mappedStatus = JOB_TO_SHIPMENT_STATUS[payload.status];
        if (mappedStatus) {
          try {
            const shipment = await db.prepare(
              "SELECT id FROM shipments WHERE job_id = ? AND direction = 'outbound' LIMIT 1"
            ).bind(id).first();
            if (shipment) {
              await db.prepare(
                "UPDATE shipments SET status = ?, updated_at = datetime('now') WHERE id = ?"
              ).bind(mappedStatus, shipment.id).run();
            }
          } catch (e) {
            console.error('Job→Shipment status sync failed:', e);
          }
        }
      }

      // bolc-01: carry a job carrier change onto unsigned BOLs still showing the old carrier.
      if ("carrier" in payload) {
        await propagateJobCarrierToBols(db, id, existing.carrier, String(payload.carrier || '').trim(), request.headers.get('X-User-Id') || null);
      }

      // Sync editable fields to linked shipment
      const SYNC_FIELDS_JOB_TO_SHIPMENT = {
        customer:   'customer',
        carrier:    'carrier',
        method:     'method',
        ship_date:  'ship_date',
        location:   'destination',
        total_bdft: 'total_bdft',
        load_count: 'load_count',
      };

      const syncSets = [];
      const syncBinds = [];
      for (const [jobField, shipField] of Object.entries(SYNC_FIELDS_JOB_TO_SHIPMENT)) {
        if (jobField in payload) {
          syncSets.push(`${shipField} = ?`);
          if (['total_bdft', 'load_count'].includes(jobField)) {
            syncBinds.push(Number(payload[jobField]) || 0);
          } else {
            syncBinds.push(String(payload[jobField] || '').trim());
          }
        }
      }

      if (syncSets.length > 0) {
        try {
          const shipment = await db.prepare(
            "SELECT id FROM shipments WHERE job_id = ? AND direction = 'outbound' LIMIT 1"
          ).bind(id).first();
          if (shipment) {
            syncSets.push("updated_at = datetime('now')");
            syncBinds.push(shipment.id);
            await db.prepare(`UPDATE shipments SET ${syncSets.join(', ')} WHERE id = ?`).bind(...syncBinds).run();
          }
        } catch (e) {
          console.error('Job→Shipment field sync failed:', e);
        }
      }

      await logActivity(db, 'update', 'job', id,
        `Updated job "${payload.customer || ''}" — status: ${payload.status || ''}`,
        { fields_updated: Object.keys(payload).filter(k => k !== 'id') }
      );
      await computeAndPersistHoleyChunks(db, id, job);
      return json({ ok: true, message: "Job updated.", job: { ...job, processes: safeJsonParse(job.processes, []), line_items: liRows.results || [] } });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  // ── DELETE ───────────────────────────────────────────────────────────────
  if (request.method === "DELETE") {
    let payload;
    try { payload = await request.json(); }
    catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const id = String(payload.id || "").trim();
    if (!id) return json({ ok: false, error: "id is required." }, 400);

    if (!canJobAction(request, "jobs.archive")) {
      return json({ ok: false, error: "Deleting jobs requires Job Board — Archive / delete jobs." }, 403);
    }
    const existing = await db.prepare("SELECT id, trailer_group_id FROM jobs WHERE id = ?").bind(id).first();
    if (!existing) return json({ ok: false, error: "Job not found." }, 404);

    try {
      // Delete workflow children in child→parent order before deleting the job.
      // Deliberately NOT deleting block_consumption_log — those rows are inventory
      // accounting records; removing them would corrupt production yield history.
      await db.prepare("DELETE FROM loading_photos WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM loading_assignments WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM bols WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM saved_loads WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM shipments WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM job_line_items WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM cutting_sessions WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM cutting_lines WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM job_prints WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM job_load_times WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM job_load_carriers WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM job_live_load_times WHERE job_id = ?").bind(id).run();
      await db.prepare("DELETE FROM jobs WHERE id = ?").bind(id).run();

      // Linking Rule 1 — never leave a group of one. The deleted job may have been half of a
      // two-job trailer group; if exactly one member survives, its group id is now meaningless.
      // Mirrors the PUT unlink path. Best-effort: a cleanup failure must not fail the delete,
      // which has already succeeded and cannot be rolled back at this point.
      if (existing.trailer_group_id) {
        try {
          const survivors = await db.prepare(
            "SELECT id FROM jobs WHERE trailer_group_id = ?"
          ).bind(existing.trailer_group_id).all();
          const survivorRows = survivors.results || [];
          if (survivorRows.length === 1) {
            // stops-01: the survivor leaves the group, so its stop (and its BOLs' copy) clears too.
            await db.batch([
              db.prepare(
                "UPDATE jobs SET trailer_group_id = NULL, trailer_stop = NULL, updated_at = ? WHERE id = ?"
              ).bind(new Date().toISOString().replace('T', ' ').slice(0, 19), survivorRows[0].id),
              db.prepare("UPDATE bols SET trailer_stop = NULL WHERE job_id = ?").bind(survivorRows[0].id),
            ]);
          }
        } catch { /* non-fatal: the job is already deleted */ }
      }

      await logActivity(db, 'delete', 'job', id, `Deleted job ${id}`, { id });
      return json({ ok: true, message: "Job deleted." });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  return json({ ok: false, error: "Method Not Allowed" }, 405);
}


// =============================================================================
// HANDLER: /api/address/validate  (POST) — Lob US Verifications (CASS standardize)
// =============================================================================

export async function handleApiAddressValidate(request, env) {
  if (!env.LOB_API_KEY) return json({ ok: false, error: 'LOB_API_KEY not configured' }, 500);

  let payload;
  try { payload = await request.json(); }
  catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

  const street  = String(payload.street  || "").trim();
  const street2 = String(payload.street2 || "").trim();
  const city    = String(payload.city    || "").trim();
  const state   = String(payload.state   || "").trim();
  const zip     = String(payload.zip     || "").trim();
  const db      = env.DB;

  let status, standardized = null, deliverability = null, reason = null, errorDetail = null;

  const keyMode = env.LOB_API_KEY.startsWith('test_') ? 'test'
    : env.LOB_API_KEY.startsWith('live_') ? 'live'
    : 'unknown';

  try {
    const form = new URLSearchParams();
    form.set('primary_line', street);
    if (street2) form.set('secondary_line', street2);
    form.set('city', city);
    form.set('state', state);
    form.set('zip_code', zip);

    const resp = await fetch('https://api.lob.com/v1/us_verifications', {
      method: 'POST',
      headers: {
        Authorization:  `Basic ${btoa(env.LOB_API_KEY + ':')}`,
        Accept:         'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    if (!resp.ok) throw new Error(`Lob ${resp.status}: ${await resp.text()}`);

    const lob = await resp.json();
    deliverability = lob.deliverability;

    if (deliverability === 'undeliverable' || deliverability === 'no_match') {
      status = 'unverifiable';
    } else {
      const components = lob.components || {};
      standardized = {
        street:  lob.primary_line   || '',
        street2: lob.secondary_line || '',
        city:    components.city            || '',
        state:   components.state           || '',
        zip:     components.zip_code        || '',
        zip4:    components.zip_code_plus_4 || '',
      };
      const norm = (s) => String(s || '').trim().toLowerCase();
      const isExact =
        norm(standardized.street)  === norm(street)  &&
        norm(standardized.street2) === norm(street2) &&
        norm(standardized.city)    === norm(city)    &&
        norm(standardized.state)   === norm(state)   &&
        norm(standardized.zip)     === norm(zip);
      status = isExact ? 'verified' : 'corrected';
    }
  } catch (e) {
    console.error('Address validation (Lob) error — never blocks entry:', String(e?.message || e));
    status = 'unverifiable';
    reason = 'lob_error';
    errorDetail = String(e?.message || e).slice(0, 500);
  }

  if (db) {
    await logActivity(db, 'validate', 'address', null, `Address ${status}`,
      { city, state, zip, deliverability, reason, key_mode: keyMode, error_detail: errorDetail });
  }

  return json({ ok: true, data: { status, standardized, deliverability, reason, error_detail: errorDetail, key_mode: keyMode } });
}


// =============================================================================
// HANDLER: /api/bead-types  (GET / POST / PUT / DELETE)
// =============================================================================

export async function handleApiShipments(request, env) {
  const db     = env.DB;
  const method = request.method.toUpperCase();
  const url    = new URL(request.url);

  if (method === "GET") {
    const direction = url.searchParams.get("direction");
    const status    = url.searchParams.get("status");
    const jobId     = url.searchParams.get("job_id");

    // Deep-link support: fetch a single shipment by id (used by notification click-through
    // to resolve shipment.id -> job_id). Read-only; already gated under logistics.
    const byId = url.searchParams.get("id");
    if (byId) {
      try {
        const row = await db.prepare("SELECT * FROM shipments WHERE id = ?").bind(byId).first();
        return json({ ok: true, data: row || null });
      } catch (e) {
        return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
      }
    }

    const days      = parseInt(url.searchParams.get("days") || "30", 10);
    const week      = url.searchParams.get("week"); // YYYY-MM-DD of week start (Mon)

    const where = [];
    const vals  = [];

    if (week) {
      // week window: Mon through Sun (+6 days)
      where.push("ship_date >= ? AND ship_date <= date(?, '+6 days')");
      vals.push(week, week);
    } else {
      where.push("created_at >= datetime('now', ? || ' days')");
      vals.push(`-${days}`);
    }

    if (direction) { where.push("direction = ?"); vals.push(direction); }

    if (status) {
      const statuses = status.split(",").map(s => s.trim()).filter(Boolean);
      if (statuses.length === 1) {
        where.push("status = ?");
        vals.push(statuses[0]);
      } else if (statuses.length > 1) {
        where.push(`status IN (${statuses.map(() => "?").join(",")})`);
        vals.push(...statuses);
      }
    }

    if (jobId) { where.push("job_id = ?"); vals.push(jobId); }

    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";

    try {
      const { results } = await db.prepare(
        `SELECT *, (SELECT COUNT(*) FROM bols b WHERE b.job_id = shipments.job_id) AS bol_count FROM shipments ${clause} ORDER BY ship_date DESC, created_at DESC`
      ).bind(...vals).all();
      return json({ ok: true, data: results });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  if (method === "POST") {
    let payload;
    try { payload = await request.json(); }
    catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const direction = String(payload.direction || "").trim();
    if (!["inbound", "outbound"].includes(direction)) {
      return json({ ok: false, error: "direction must be 'inbound' or 'outbound'." }, 400);
    }

    const ship_date = String(payload.ship_date || "").trim();
    if (ship_date && !/^\d{4}-\d{2}-\d{2}$/.test(ship_date)) {
      return json({ ok: false, error: "ship_date must be YYYY-MM-DD." }, 400);
    }

    const validStatuses = ["awaiting", "not_started", "in_production", "ready_to_ship", "loading", "loaded", "in_transit", "delivered", "cancelled", "scheduled"];
    const status = String(payload.status || "awaiting").trim();
    if (!validStatuses.includes(status)) {
      return json({ ok: false, error: `status must be one of: ${validStatuses.join(", ")}` }, 400);
    }

    const id            = crypto.randomUUID();
    const job_id        = payload.job_id        ? String(payload.job_id).trim()        : null;
    const customer      = String(payload.customer      || "").trim();
    const carrier       = String(payload.carrier       || "").trim();
    const method_val    = String(payload.method        || "").trim();
    const bol_number    = String(payload.bol_number    || "").trim();
    const origin        = String(payload.origin        || "").trim();
    const destination   = String(payload.destination   || "").trim();
    const total_bdft    = Number(payload.total_bdft    ?? 0);
    const load_count    = Math.max(1, parseInt(payload.load_count ?? 1, 10));
    const weight_lbs    = Number(payload.weight_lbs    ?? 0);
    const bead_type     = String(payload.bead_type     || "").trim();
    const notes         = String(payload.notes         || "").trim();
    const trailer_number = String(payload.trailer_number || "").trim();
    const delivery_time  = String(payload.delivery_time  || "").trim();
    const scrap_pickup   = String(payload.scrap_pickup   || "").trim();
    const delivery_incident       = payload.delivery_incident ? 1 : 0;
    const delivery_incident_notes = String(payload.delivery_incident_notes || "").trim();

    try {
      await db.prepare(`
        INSERT INTO shipments
          (id, direction, job_id, customer, carrier, method, bol_number, origin, destination,
           ship_date, status, total_bdft, load_count, weight_lbs, bead_type, notes, trailer_number,
           delivery_time, scrap_pickup, delivery_incident, delivery_incident_notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, direction, job_id, customer, carrier, method_val, bol_number, origin, destination,
        ship_date, status, total_bdft, load_count, weight_lbs, bead_type, notes, trailer_number,
        delivery_time, scrap_pickup, delivery_incident, delivery_incident_notes
      ).run();

      const row = await db.prepare("SELECT * FROM shipments WHERE id = ?").bind(id).first();
      await logActivity(db, 'create', 'shipment', id,
        `Created shipment for ${customer} — ${direction} ${status}`,
        { customer, direction, status, ship_date }
      );
      return json({ ok: true, data: row }, 201);
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  if (method === "PUT") {
    let payload;
    try { payload = await request.json(); }
    catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const id = String(payload.id || "").trim();
    if (!id) return json({ ok: false, error: "id is required." }, 400);

    const existing = await db.prepare("SELECT id FROM shipments WHERE id = ?").bind(id).first();
    if (!existing) return json({ ok: false, error: "Shipment not found." }, 404);

    const allowed = [
      "customer", "carrier", "method", "bol_number", "origin", "destination",
      "ship_date", "status", "total_bdft", "load_count",
      "weight_lbs", "bead_type", "notes", "job_id", "trailer_number",
      "delivery_time", "scrap_pickup",
      "delivery_incident", "delivery_incident_notes",
    ];
    const sets = [];
    const vals = [];

    for (const key of allowed) {
      if (!(key in payload)) continue;
      sets.push(`${key} = ?`);
      const raw = payload[key];
      if (key === "job_id") {
        vals.push(raw ? String(raw).trim() : null);
      } else if (key === "delivery_incident") {
        vals.push(raw ? 1 : 0);
      } else if (["total_bdft", "weight_lbs"].includes(key)) {
        vals.push(Number(raw ?? 0));
      } else if (key === "load_count") {
        vals.push(Math.max(1, parseInt(raw ?? 1, 10)));
      } else {
        vals.push(String(raw ?? "").trim());
      }
    }

    if (sets.length === 0) return json({ ok: false, error: "No fields to update." }, 400);

    sets.push("updated_at = datetime('now')");
    vals.push(id);

    try {
      await db.prepare(`UPDATE shipments SET ${sets.join(", ")} WHERE id = ?`).bind(...vals).run();
      const row = await db.prepare("SELECT * FROM shipments WHERE id = ?").bind(id).first();

      // Reverse write-through: logistics dashboard status change → job + loading_assignments
      if (payload.status && row.job_id) {
        const SHIPMENT_TO_JOB_STATUS = {
          not_started:   'not_started',
          in_production: 'in_production',
          ready_to_ship: 'done',
          awaiting:      'loading',
          loading:       'loading',
          loaded:        'loading',
          in_transit:    'shipped',
          delivered:     'shipped',
        };
        const mappedJobStatus = SHIPMENT_TO_JOB_STATUS[payload.status];

        // Single source of truth for jobs.status lifecycle rank (L17 forward-only guard below).
        const JOB_STATUS_RANK = {
          not_started:   0,
          in_production: 1,
          done:          2,
          loading:       3,
          shipped:       4,
        };

        let jobRow = null;
        try {
          jobRow = await db.prepare("SELECT status, method FROM jobs WHERE id = ?").bind(row.job_id).first();
        } catch (e) {
          console.error('Shipment→Job lookup failed:', e);
        }

        if (mappedJobStatus && jobRow && jobRow.status !== mappedJobStatus) {
          // Forward-only: a shipment edited backward must never silently regress the linked job
          // (e.g. out of 'shipped' or 'archived'). WHERE-clause guard keeps the check atomic with
          // the write. 'shipped'/'archived' are absolutely protected regardless of rank.
          // Rank CASE is generated from JOB_STATUS_RANK — the ordering lives in exactly one place.
          const mappedRank = JOB_STATUS_RANK[mappedJobStatus] ?? -1;
          const rankCase = `CASE status ${
            Object.entries(JOB_STATUS_RANK).map(([s, r]) => `WHEN '${s}' THEN ${r}`).join(' ')
          } ELSE -1 END`;
          try {
            await db.prepare(`
              UPDATE jobs SET status = ?, updated_at = datetime('now')
              WHERE id = ?
                AND status NOT IN ('shipped', 'archived')
                AND (${rankCase}) < ?
            `).bind(mappedJobStatus, row.job_id, mappedRank).run();
          } catch (e) {
            console.error('Shipment→Job status sync failed:', e);
          }
        }

        // Mirror active loading-stage + transit statuses directly to loading_assignments
        // (same pattern as the driver QR flow). loading/loaded keep the cards in sync when a
        // manager advances status from the logistics dashboard instead of the loading board.
        if (['loading', 'loaded', 'in_transit', 'delivered'].includes(payload.status)) {
          try {
            const nowSync = new Date().toISOString();
            await db.prepare(
              "UPDATE loading_assignments SET loading_status = ?, updated_at = ? WHERE job_id = ? AND loading_status != 'archived'"
            ).bind(payload.status, nowSync, row.job_id).run();
          } catch (e) {
            console.error('Shipment→LoadingAssignment status sync failed:', e);
          }
        }

        // Re-queue: pulling back to ready_to_ship returns non-pickup card to awaiting queue
        if (payload.status === 'ready_to_ship' && jobRow && (jobRow.method || '').toLowerCase() !== 'customer pickup') {
          try {
            const nowReq = new Date().toISOString();
            await db.prepare(
              "UPDATE loading_assignments SET loading_status = 'awaiting', bay_id = NULL, updated_at = ? WHERE job_id = ? AND loading_status != 'archived'"
            ).bind(nowReq, row.job_id).run();
          } catch (e) {
            console.error('Shipment→LoadingAssignment re-queue failed:', e);
          }
        }
      }

      await logActivity(db, 'update', 'shipment', id,
        `Updated shipment ${id} — status: ${payload.status || ''}`,
        { fields_updated: Object.keys(payload).filter(k => k !== 'id') }
      );
      return json({ ok: true, data: row });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  if (method === "DELETE") {
    let payload;
    try { payload = await request.json(); }
    catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

    const id = String(payload.id || "").trim();
    if (!id) return json({ ok: false, error: "id is required." }, 400);

    const existing = await db.prepare("SELECT id FROM shipments WHERE id = ?").bind(id).first();
    if (!existing) return json({ ok: false, error: "Shipment not found." }, 404);

    try {
      await db.prepare("DELETE FROM shipments WHERE id = ?").bind(id).run();
      await logActivity(db, 'delete', 'shipment', id, `Deleted shipment ${id}`, { id });
      return json({ ok: true, message: "Shipment deleted." });
    } catch (e) {
      return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
    }
  }

  return json({ ok: false, error: "Method Not Allowed" }, 405);
}

// P333: assignable users = active members of the "cutting team" role (by name, not hardcoded id).
export async function handleApiAssignableUsers(request, env) {
  const db = env.DB;
  if (!db) return json({ ok: false, error: "Missing D1 binding: DB" }, 500);
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405);
  try {
    const rows = await db.prepare(
      `SELECT DISTINCT u.id, u.display_name AS name, u.username
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r1 ON r1.id = ur.role_id
         LEFT JOIN roles r2 ON r2.id = u.role_id
        WHERE u.is_active = 1
          AND (LOWER(r1.name) = 'cutting team' OR LOWER(r2.name) = 'cutting team')
        ORDER BY u.display_name COLLATE NOCASE`
    ).all();
    return json({ ok: true, users: rows.results || [] });
  } catch (e) {
    return json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, 500);
  }
}

// P379: POST /api/holey-chunks/preview — compute-only chunk preview for order entry.
// Body: { items:[{thickness,qty}], height?, kerf? }. No DB writes, no persistence. Order entry posts
// already-resolved {thickness,qty} (it knows the matched HB part heights client-side); the
// authoritative persist path (computeAndPersistHoleyChunks) resolves from stored parts on save.
// Unmapped in API_PERMISSION_MAP (compute-only, exposes no stored data). Since QC Cleanup-11 (RT-03)
// unmapped POST/PUT/DELETE routes are denied by default — this one is explicitly allowlisted in
// UNMAPPED_API_MUTATION_ALLOWLIST (lib/core.js), not fail-open.
export async function handleHoleyChunksPreview(request, env) {
  const db = env.DB; // unused today; kept for signature parity with other handlers
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'Invalid JSON' }, 400); }
  const items = Array.isArray(body && body.items) ? body.items : [];
  const opts = {};
  if (Number.isFinite(Number(body && body.height))) opts.height = Number(body.height);
  if (Number.isFinite(Number(body && body.kerf)))   opts.kerf   = Number(body.kerf);
  const result = nestHoleyChunks(items, opts);
  return json({ ok: true, ...result });
}

// P390: repeatable recompute of persisted HB chunk plans after a nester change. Loops every
// non-archived job with Holey Board line items and re-runs computeAndPersistHoleyChunks so
// hb_chunks_required / hb_chunk_breakdown reflect the current nester (height/kerf). Non-destructive
// (deterministic rewrite of authoritative values). Gated admin-only via API_PERMISSION_MAP.
export async function handleHoleyChunksBackfill(request, env) {
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
  const db = env.DB;
  const rows = await db.prepare(
    `SELECT DISTINCT j.id AS id
       FROM jobs j
       JOIN job_line_items jli ON jli.job_id = j.id
       JOIN parts p ON p.id = jli.part_id
      WHERE p.category = 'Holey Board' AND j.archived_at IS NULL`
  ).all();
  const ids = (rows.results || []).map((r) => r.id);
  let updated = 0;
  for (const id of ids) { await computeAndPersistHoleyChunks(db, id, null); updated++; }

  // P390 follow-up: the query above only finds jobs with a LIVE Holey Board line item, so a job
  // edited to remove its last HB line never appears here and keeps a stale persisted chunk count.
  // Find those separately (non-NULL hb_chunks_required, no HB line item left) and clear them via
  // the same helper, which already nulls both columns out when it finds zero HB items.
  const staleRows = await db.prepare(
    `SELECT j.id AS id
       FROM jobs j
      WHERE j.hb_chunks_required IS NOT NULL
        AND j.archived_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM job_line_items jli
            JOIN parts p ON p.id = jli.part_id
           WHERE jli.job_id = j.id AND p.category = 'Holey Board'
        )`
  ).all();
  const staleIds = (staleRows.results || []).map((r) => r.id);
  for (const id of staleIds) { await computeAndPersistHoleyChunks(db, id, null); updated++; }

  return json({ ok: true, updated, total: ids.length + staleIds.length });
}

