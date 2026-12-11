// src/lib/board/linkCandidates.ts
// lgx-link-01 — pure (no D1) trailer-group link-candidate list for GET /v2/api/board/link-candidates.
// Predicts the legacy server rules in _worker.js/routes/jobs.js (the `"trailer_group_id" in payload`
// block of the jobs PUT), which stay the authority; this only decides what the picker offers.
//   - never self, never archived, never a different trimmed ship_date (unset matches unset)
//   - self archived → nothing (409 job_archived)
//   - self grouped → only ungrouped rows (another group → 409 group_conflict); empty when full
//   - self ungrouped → ungrouped rows + grouped rows whose group has room
// Group sizes count archived members too, matching legacy's `COUNT(*) … WHERE trailer_group_id = ?`.
import { MAX_TRAILER_GROUP_JOBS } from "@/lib/trailerStops";

export interface LinkCandidateRow {
  id: string;
  customer: string | null;
  invoice_number: string | null;
  ship_date: string | null;
  trailer_group_id: string | null;
  archived_at: string | null;
}
export interface LinkCandidate {
  id: string;
  customer: string | null;
  invoice_number: string | null;
  ship_date: string | null;
  trailer_group_id: string | null;
  /** Members in the candidate's group (0 when ungrouped). */
  group_size: number;
}
export interface LinkCandidatesResult {
  /** Members in THIS job's group (0 when ungrouped). */
  group_size: number;
  group_full: boolean;
  candidates: LinkCandidate[];
}

const trimDate = (d: string | null | undefined) => String(d ?? "").trim();

/** `self` is the stored job row; `sameDay` is every job sharing its trimmed ship_date (self included or not). */
export function linkCandidates(self: LinkCandidateRow, sameDay: LinkCandidateRow[]): LinkCandidatesResult {
  // Dedupe by id (self wins) so a self row inside sameDay isn't counted twice.
  const byId = new Map<string, LinkCandidateRow>();
  for (const r of sameDay) byId.set(r.id, r);
  byId.set(self.id, self);
  const rows = Array.from(byId.values());

  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.trailer_group_id) counts.set(r.trailer_group_id, (counts.get(r.trailer_group_id) ?? 0) + 1);
  }
  const sizeOf = (g: string | null) => (g ? counts.get(g) ?? 0 : 0);

  const groupSize = sizeOf(self.trailer_group_id);
  const groupFull = !!self.trailer_group_id && groupSize >= MAX_TRAILER_GROUP_JOBS;
  const result = (candidates: LinkCandidate[]): LinkCandidatesResult => ({
    group_size: groupSize,
    group_full: groupFull,
    candidates,
  });

  if (self.archived_at || groupFull) return result([]);

  const selfDate = trimDate(self.ship_date);
  const candidates: LinkCandidate[] = rows
    .filter((r) =>
      r.id !== self.id &&
      !r.archived_at &&
      trimDate(r.ship_date) === selfDate &&
      (!r.trailer_group_id ||
        (!self.trailer_group_id && sizeOf(r.trailer_group_id) < MAX_TRAILER_GROUP_JOBS)),
    )
    .map((r) => ({
      id: r.id,
      customer: r.customer,
      invoice_number: r.invoice_number,
      ship_date: r.ship_date,
      trailer_group_id: r.trailer_group_id,
      group_size: sizeOf(r.trailer_group_id),
    }));

  candidates.sort((a, b) => {
    const ga = a.trailer_group_id ? 1 : 0;
    const gb = b.trailer_group_id ? 1 : 0;
    if (ga !== gb) return ga - gb;
    const inv = (a.invoice_number ?? "").localeCompare(b.invoice_number ?? "");
    if (inv !== 0) return inv;
    return (a.customer ?? "").localeCompare(b.customer ?? "");
  });

  return result(candidates);
}
