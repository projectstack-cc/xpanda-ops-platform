// src/components/schedule/bandTotals.ts
// sched-roll-01: band totals shared by WeekBand (desk + fallback TV) and RollingBand (TV). Moved
// verbatim out of WeekBand.tsx.
import type { ScheduleDayGroup } from "@/types/schedule";

// Week totals derived straight from the rows already on the board — no separate endpoint or
// sheet cell read, so this stays in lockstep with whatever the board itself is showing.
// total_bdft IS per sheet row (column H; a continuation row like "^^^" comes through null via
// numOrNull, contributing 0), so summing every row is correct. chunks_required is NOT per row —
// schedule-board/route.ts's fetchChunksByJob keys it by job_id and every row matching that job
// gets the same number back. A job routinely splits its invoice across multiple delivery days
// within one week (documented live in schedule-ingest.ts's matchAndUpsert comment), so summing
// every row would double/triple-count that job's chunks; dedupe by job_id instead.
export function weekTotals(days: ScheduleDayGroup[]): { bdft: number; chunks: number } {
  let bdft = 0;
  let chunks = 0;
  const chunkedJobIds = new Set<string>();
  for (const day of days) {
    for (const row of day.rows) {
      if (row.total_bdft != null) bdft += row.total_bdft;
      if (row.chunks_required != null && row.job_id && !chunkedJobIds.has(row.job_id)) {
        chunkedJobIds.add(row.job_id);
        chunks += row.chunks_required;
      }
    }
  }
  return { bdft, chunks };
}
