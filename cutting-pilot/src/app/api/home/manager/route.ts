// src/app/api/home/manager/route.ts  →  GET /v2/api/home/manager   (home-02)
// The manager home's live panels: KPI row, today's/tomorrow's shipments, needs attention, cutting progress.
// Gated on `home.manager` (view) by middleware's own PERMISSION_MAP row; Administrators pass. Read-only, no-store.
// All logic is lib/home/manager.ts (loadManagerHome), which reads through the existing route/lib queries — see its
// header for the source of each part. One Promise.all for the independent reads.
//
// Cutting cards — how each line is derived (from the tables the cutting pages use):
// - Main Line / Blue Line (cutting_sessions, cutting_lines, cut_plan_lines; /v2/cutting):
//   current = the line's most recently started OPEN cutting_sessions row (two operators on one line → the newest);
//   done = cutting_lines.qty_done (what the board records at each stop/progress entry), total = cut_plan_lines.qty_target
//   (else cutting_lines.qty_target), unit "chunks" when the plan line is chunk-unit (HB guillotine), else "pcs";
//   at_risk = the current job is in the shift-risk set (shiftRiskJobs: last assigned shift = this shift, cutting not
//   finished); jobs_left_this_shift = unfinished jobs with a chip for this shift whose cutting_lines row for this line
//   isn't complete (null when no shift is on the floor); idle = no open session, `last` = the line's latest closed
//   session (INV, whether that line is now complete, minutes since it ended).
// - Cross Cutter (chunk_sessions board 'cc' + cc_assignments; /v2/cutting/crosscutter): current = the open cc session's
//   assignment (label, qty_done of target_chunks, chunks). Assignments carry no job or shift, so invoice is null, the
//   card is never at_risk, and jobs_left_this_shift is the whole open assignment queue (status != 'complete').
// - Hole Cutter (chunk_sessions board 'hc' + hc_slots): current = the open hc session's slot (8-hole / 10-hole). Slots
//   have no job, target or queue, so invoice/done/total/jobs_left are null (no bar) and it is never at_risk.
// Each card's `reason` says which fields are null and why; nothing is estimated.
//
// Shift: shiftRisk.SHIFTS on work days, 1st 06:00–14:30 / 2nd 14:00–22:30 ET; the 14:00–14:30 overlap counts as 1st.
// Outside both (3rd shift, nights, weekends) `shift` is null and nothing is at risk.
// home-03: inside a shift, at_risk / the KPI / shift_risk rows apply only in its last 2 h (riskWindowOpen, = the
// alert's T-2h window); jobs_left_this_shift still counts the whole shift.
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/db";
import { loadManagerHome } from "@/lib/home/manager";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { DB } = await getEnv();
    const t0 = Date.now();
    const body = await loadManagerHome(DB, t0);
    return NextResponse.json(
      { ok: true, ...body },
      { headers: { "Cache-Control": "no-store", "Server-Timing": `manager;dur=${Date.now() - t0}` } }
    );
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "Server error.", detail: String(e?.message || e) }, { status: 500 });
  }
}
