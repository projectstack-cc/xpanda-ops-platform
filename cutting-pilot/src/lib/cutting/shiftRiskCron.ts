// src/lib/cutting/shiftRiskCron.ts
// Cutting shift-risk notifications (shift-alert-01). Runs from custom-worker.ts's scheduled() on
// every "*/5 * * * *" tick. At each due checkpoint (shiftRisk.ts: T-2h "at risk", end-of-shift "not
// finished"), every candidate job whose LAST assigned shift (job_shifts) is that shift and whose
// cutting isn't finished gets one `cutting.shift_risk` notification per (job, shift, shift_date,
// kind), via an atomic INSERT OR IGNORE claim on shift_risk_alerts — dispatch only when this run
// won the claim (same pattern as latePickupCron.ts). job_shifts has no date, so an unfinished job
// re-alerts every work day until cutting finishes or the chip is removed. Cron context: no session,
// no X-User-*, no cookies, and never getCloudflareContext() — the env comes from scheduled().
// home-02: the candidate query, the last-shift filter, the line counts and the "finished" skip rule moved verbatim to
// shiftRiskJobs.ts (shared with the manager home's at-risk count); behaviour unchanged.
import type { D1Database } from "@cloudflare/workers-types";
import { dispatchNotification, type PushEnv } from "@/lib/push";
import { deriveStatuses } from "@/lib/schedule-status";
import { SHIFTS, dueCheckpoints, lastShift, type ShiftKey } from "./shiftRisk";
import { allByJobIds, cuttingFinished, jobsLastOn, loadCandidateJobs, loadLineCounts } from "./shiftRiskJobs";

export interface ShiftRiskEnv extends PushEnv {
  DB: D1Database;
}

export async function runShiftRiskCheck(env: ShiftRiskEnv): Promise<void> {
  const due = dueCheckpoints(new Date());
  if (due.length === 0) return; // most ticks: no queries at all

  // Multi-shift jobs alert only on their last assigned shift.
  const dueShifts = new Set<ShiftKey>(due.map((d) => d.shift));
  const matched = jobsLastOn(await loadCandidateJobs(env.DB), dueShifts);
  if (matched.length === 0) return;

  const ids = matched.map((j) => j.jobId);
  const [countsByJob, openSessions, derived] = await Promise.all([
    loadLineCounts(env.DB, ids),
    // Derived status can read Loading while a session is still open, so check sessions directly.
    allByJobIds<{ job_id: string }>(
      env.DB,
      ids,
      (ph) => `SELECT DISTINCT job_id FROM cutting_sessions WHERE status = 'open' AND job_id IN (${ph})`
    ),
    deriveStatuses(env.DB, ids),
  ]);
  const openSessionJobs = new Set(openSessions.map((r) => r.job_id));

  let claimed = 0;
  let notified = 0;

  for (const job of matched) {
    const counts = countsByJob.get(job.jobId);
    if (cuttingFinished(counts, job.status)) continue; // cutting finished, or no cutting work on a Loading job
    const n = counts?.n ?? 0;

    const last = lastShift(job.shifts) as ShiftKey;
    const d = derived.get(job.jobId);
    const statusLabel = n === 0 ? "Not started" : d?.status ?? "Unknown";
    const pct = d?.progressPct ?? null;
    const cuttingNow = d?.status === "Cutting" || openSessionJobs.has(job.jobId);

    for (const cp of due) {
      if (cp.shift !== last) continue;
      try {
        const claim = await env.DB.prepare(
          `INSERT OR IGNORE INTO shift_risk_alerts (id, job_id, shift, shift_date, kind, notified_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
          .bind(crypto.randomUUID(), job.jobId, cp.shift, cp.shiftDate, cp.kind, new Date().toISOString())
          .run();
        if (claim.meta.changes !== 1) continue; // already sent (or another run won the claim)
        claimed++;

        const endLabel = SHIFTS[cp.shift].endLabel;
        const title =
          cp.kind === "t_minus_2h" ? `Cutting at risk — ${cp.shift} shift` : `Cutting not finished — ${cp.shift} shift`;
        const message =
          `${job.customer || "—"} · INV# ${job.invoiceNumber || "—"} · ${statusLabel}${pct != null ? ` ${pct}%` : ""}` +
          ` · ${cuttingNow ? "being cut now" : "not being cut now"}` +
          ` · ${cp.kind === "t_minus_2h" ? `shift ends ${endLabel}` : `shift ended ${endLabel}`}`;
        await dispatchNotification(env.DB, env, "cutting.shift_risk", title, message, "job", job.jobId);
        notified++;
      } catch (e) {
        console.error("shift-risk: failed for job", job.jobId, cp, e);
      }
    }
  }

  if (claimed > 0) console.log(`shift-risk: ${claimed} claimed, ${notified} notified`);
}
