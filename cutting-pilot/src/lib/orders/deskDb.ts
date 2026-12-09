// src/lib/orders/deskDb.ts — home-02 extraction (no behaviour change)
// D1 reads behind the Orders desk that another surface also needs. lib/orders/desk.ts stays pure (no DB); this holds
// the query, moved verbatim from GET /v2/api/orders/desk, so the manager home's "To enter" count runs the same SQL
// through the same toEnterQueue as the desk.
import type { D1Database } from "@cloudflare/workers-types";
import { addDaysEt, type DeskScheduleRow } from "./desk";

/** ord-dash-06: unmatched schedule rows from yesterday (ET) on with no job (archived or not) for the invoice,
 *  with the queue columns. Feed to toEnterQueue(rows, todayEt). */
export async function fetchUnmatchedScheduleRows(DB: D1Database, todayEt: string): Promise<DeskScheduleRow[]> {
  const sched = await DB.prepare(
    `SELECT s.invoice_number, s.ship_date, s.customer, s.sheet_status, s.match_job_id,
            s.load_count, s.carrier, s.delivery_time, s.total_bdft, s.location, s.created_at, s.sort_order
       FROM schedule_rows s
       LEFT JOIN jobs j ON trim(j.invoice_number) = trim(s.invoice_number)
      WHERE s.match_job_id IS NULL AND s.ship_date >= ? AND j.id IS NULL`
  ).bind(addDaysEt(todayEt, -1)).all<DeskScheduleRow>();
  return sched.results ?? [];
}
