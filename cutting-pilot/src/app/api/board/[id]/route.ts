// src/app/api/board/[id]/route.ts  →  GET/PUT /v2/api/board/:id
// GET (P439-broadened): returns the full editable subset the in-place edit modal needs — every
// text field the legacy "Edit Job" modal covers plus the derived bits (has_packing_slip, shifts,
// processes JSON). PUT stays deliberately narrow (ship_date / priority(+level) / notes / status)
// for the board's order panel (the row drop-down was removed in jbr-01) — the full edit lives at PUT /v2/api/orders/:id.
// Gated on `jobs` (view/edit) by middleware.
// chg-03: a ship_date change raises one whole-order `bol` change warning (board_ship_date) on
// on-schedule orders with BOLs. Notes / priority / status never do.
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/db";
import { canJobAction } from "@/lib/jobPerms";
import { boardStatusChangeError } from "@/lib/board/statusOptions";
import { recordBolChangeAlerts, summarizeShipDate } from "@/lib/changeAlerts";
import { dayLabel } from "@/lib/shipDateSync";

const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);
const STATUSES = ["not_started", "in_production", "done", "loading", "shipped"];
const PRIORITIES = ["normal", "rush"];

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { DB } = await getEnv();
  try {
    const job = await DB.prepare(`
      SELECT id, customer, po_number, invoice_number, status, priority, priority_level,
             ship_date, ship_day, location, delivery_time, method, carrier,
             load_count, total_bdft, notes, cutting_instructions, packing_instructions,
             contact_name, contact_phone,
             ship_to_company, ship_to_attention, ship_to_street, ship_to_street2,
             ship_to_city, ship_to_state, ship_to_zip, source, processes, hb_chunk_breakdown, hb_on_hand, hb_chunk_plan, trailer_group_id, offload_zones_enabled,
             (packing_slip_key IS NOT NULL OR packing_slip_pdf IS NOT NULL) AS has_packing_slip,
             (SELECT COUNT(*) FROM bols b WHERE b.job_id = jobs.id) AS bol_count
        FROM jobs WHERE id = ?
    `).bind(id).first<any>();
    if (!job) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
    const li = await DB.prepare(`
      SELECT id, part_id, part_number, description, quantity, dimensions, density, offload_seq, zone_label, zone_bdft
        FROM job_line_items WHERE job_id = ? ORDER BY sort_order ASC
    `).bind(id).all();
    // shifts[] — mirrors /api/jobs/:id/shifts GET for the modal's chip section. Lazily fetched
    // here so the modal can read a single /v2/api/board/:id response instead of also firing
    // /v2/api/orders/:id/shifts on open. assignees stay lazy (the modal fires /api/jobs/:id/assignments).
    const sh = await DB.prepare(
      `SELECT shift FROM job_shifts WHERE job_id = ? ORDER BY shift`
    ).bind(id).all();
    return NextResponse.json({
      ok: true,
      job: {
        ...job,
        has_packing_slip: !!job.has_packing_slip,
        offload_zones_enabled: !!job.offload_zones_enabled,
        bol_count: Number(job.bol_count) || 0,
        // Parse processes JSON defensively so a malformed cell doesn't crash the modal.
        processes: (() => {
          try { return job.processes ? JSON.parse(job.processes) : []; }
          catch { return []; }
        })(),
      },
      line_items: li.results ?? [],
      shifts: (sh.results ?? []).map((r: any) => r.shift),
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { DB } = await getEnv();
  const actorId = request.headers.get("X-User-Id") || "";
  if (!actorId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let p: any;
  try { p = await request.json(); } catch { return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 }); }

  const sets: string[] = [];
  const binds: any[] = [];
  const s = (v: any) => String(v ?? "").trim();

  if ("ship_date" in p) { sets.push("ship_date = ?"); binds.push(s(p.ship_date)); }
  if ("notes" in p)     { sets.push("notes = ?");     binds.push(s(p.notes)); }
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
  if ("status" in p) {
    const v = s(p.status);
    if (!STATUSES.includes(v)) return NextResponse.json({ ok: false, error: "Invalid status." }, { status: 400 });
    // Guard: don't let the board move a job out of a terminal/loading state, or into one
    // (jb-15: those belong to the logistics and dock flows). This is a deliberately narrower rule than the legacy PUT /api/jobs (which allows any of the 5
    // states unconditionally on that endpoint) — the board's editable subset is intentionally
    // conservative per the locked scoping; full status control stays in the legacy/job-detail flow.
    const cur = await DB.prepare("SELECT status, archived_at FROM jobs WHERE id = ?").bind(id).first<any>();
    if (!cur) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
    if (cur.archived_at) return NextResponse.json({ ok: false, error: "Job is archived." }, { status: 400 });
    if (v !== cur.status && !canJobAction(request, "jobs.status")) {
      return NextResponse.json({ ok: false, error: "Changing job status requires Job Board — Change job status." }, { status: 403 });
    }
    const statusError = boardStatusChangeError(cur.status, v);
    if (statusError) return NextResponse.json({ ok: false, error: statusError }, { status: 400 });
    sets.push("status = ?"); binds.push(v);
  }

  if (!sets.length) return NextResponse.json({ ok: false, error: "Nothing to update." }, { status: 400 });
  sets.push("updated_at = ?"); binds.push(now());

  try {
    // chg-03: the stored ship date, read before the write (only when this PUT sets one).
    const prevShip = "ship_date" in p
      ? await DB.prepare("SELECT ship_date FROM jobs WHERE id = ?").bind(id).first<{ ship_date: string | null }>()
      : null;
    await DB.prepare(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, id).run();
    if (prevShip) {
      const from = String(prevShip.ship_date ?? "").trim().slice(0, 10);
      const to = s(p.ship_date).slice(0, 10);
      // recordBolChangeAlerts reads the post-save status (this call may change it too); never throws.
      if (from !== to) {
        await recordBolChangeAlerts(DB, id, "board_ship_date", actorId, [{
          load_number: null,
          summary: summarizeShipDate(dayLabel(from), dayLabel(to)),
          detail: { from, to },
        }]);
      }
    }
    // Activity log — same live schema as P338/P341's writes:
    // (id, timestamp, action, entity_type, entity_id, summary, detail, user_id, created_at).
    try {
      const ts = now();
      await DB.prepare(
        `INSERT INTO activity_log
           (id, timestamp, action, entity_type, entity_id, summary, detail, user_id, created_at)
         VALUES (?, ?, 'update', 'job', ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(), ts, id,
        `Job updated via board (${Object.keys(p).join(", ")})`,
        JSON.stringify({ via: "board", fields: Object.keys(p) }),
        actorId, ts,
      ).run();
    } catch (e: any) { console.error("activity_log failed:", String(e?.message || e)); }
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
