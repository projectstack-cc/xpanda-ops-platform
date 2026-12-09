// src/lib/cutting/shiftRiskJobs.ts — home-02 extraction (no behaviour change)
// The D1 side of the cutting shift-risk check, moved out of shiftRiskCron.ts so the manager home
// (GET /v2/api/home/manager) counts exactly the jobs the shift-risk alert is about:
// - loadCandidateJobs: active jobs (not archived; not_started / in_production / loading) with their job_shifts chips;
// - loadLineCounts: cutting_lines count + complete count per job;
// - cuttingFinished: the alert's skip rule (every line complete, or no lines on a job already Loading).
// A job belongs to the shift it is LAST assigned to (lastShift in shiftRisk.ts). Read-only.
import type { D1Database } from "@cloudflare/workers-types";
import { lastShift, type ShiftKey } from "./shiftRisk";

const CHUNK = 90; // D1 100-bound-param ceiling

export interface CandidateJob {
  jobId: string;
  customer: string | null;
  invoiceNumber: string | null;
  status: string;
  shifts: string[];
}

export interface LineCounts { n: number; complete: number }

export async function allByJobIds<T>(db: D1Database, ids: string[], sqlFor: (ph: string) => string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const { results } = await db.prepare(sqlFor(chunk.map(() => "?").join(","))).bind(...chunk).all<T>();
    out.push(...(results ?? []));
  }
  return out;
}

/** Active jobs that carry at least one job_shifts chip, with all their chips (insertion order). */
export async function loadCandidateJobs(db: D1Database): Promise<CandidateJob[]> {
  const { results } = await db.prepare(
    `SELECT js.job_id, js.shift, j.customer, j.invoice_number, j.status
       FROM job_shifts js
       JOIN jobs j ON j.id = js.job_id
      WHERE j.archived_at IS NULL
        AND j.status IN ('not_started','in_production','loading')`
  ).all<{ job_id: string; shift: string; customer: string | null; invoice_number: string | null; status: string }>();

  const byJob = new Map<string, CandidateJob>();
  for (const r of results ?? []) {
    let job = byJob.get(r.job_id);
    if (!job) {
      job = { jobId: r.job_id, customer: r.customer, invoiceNumber: r.invoice_number, status: r.status, shifts: [] };
      byJob.set(r.job_id, job);
    }
    job.shifts.push(r.shift);
  }
  return Array.from(byJob.values());
}

/** Jobs whose LAST assigned shift is one of `shifts` (multi-shift jobs count only on their last shift). */
export function jobsLastOn(jobs: CandidateJob[], shifts: ReadonlySet<ShiftKey>): CandidateJob[] {
  return jobs.filter((j) => {
    const last = lastShift(j.shifts);
    return last != null && shifts.has(last);
  });
}

export async function loadLineCounts(db: D1Database, ids: string[]): Promise<Map<string, LineCounts>> {
  const rows = await allByJobIds<{ job_id: string; n: number; complete: number }>(
    db,
    ids,
    (ph) =>
      `SELECT job_id, COUNT(*) AS n, SUM(line_status = 'complete') AS complete
         FROM cutting_lines WHERE job_id IN (${ph}) GROUP BY job_id`
  );
  return new Map(rows.map((r) => [r.job_id, { n: Number(r.n) || 0, complete: Number(r.complete) || 0 }]));
}

/** The alert's skip rule: cutting finished (every line complete), or no cutting work on a job already Loading. */
export function cuttingFinished(counts: LineCounts | undefined, status: string): boolean {
  const { n, complete } = counts ?? { n: 0, complete: 0 };
  if (n > 0 && complete === n) return true;
  if (n === 0 && status === "loading") return true;
  return false;
}
