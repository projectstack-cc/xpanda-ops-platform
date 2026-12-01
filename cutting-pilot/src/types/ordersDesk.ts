// src/types/ordersDesk.ts — ord-dash-01
// Response contract for GET /v2/api/orders/desk (Orders intake desk). Shared with ord-dash-02 (UI).

export type AttentionRule =
  /** @deprecated ord-dash-06: no longer emitted into attention[] — the desk's `to_enter` queue replaces it.
   *  Kept in the union so older clients still type-check. */
  | "schedule_gap"        // on the schedule sheet, no job
  | "schedule_changed"    // ord-dash-05: unacked sheet-driven ship date/time change (job_load_times)
  | "no_ship_date"
  | "no_processes"
  | "blank_dims"
  | "address_unverified";

export interface AttentionItem {
  rule: AttentionRule;
  job_id: string | null;          // null for schedule_gap
  invoice_number: string | null;
  customer: string | null;
  ship_date: string | null;       // YYYY-MM-DD
  detail: string | null;          // e.g. "Lines 2, 5" for blank_dims; ship_to_verified value; schedule sheet_status;
                                  // schedule_changed: "Thurs 8:30AM → Tues 8:30AM" / "Load 1: … → …; Load 3: … → …"
}

export interface DeskRecentRow {
  id: string;
  invoice_number: string | null;
  customer: string | null;
  ship_date: string | null;
  status: string;
  source: string | null;
  total_bdft: number | null;
  load_count: number | null;
  line_count: number;
  created_at: string;             // raw stored value
  created_et_date: string;        // YYYY-MM-DD in America/New_York
  archived: boolean;
  attention: AttentionRule[];     // this job's open rules (empty if none / out of scope)
}

export interface DeskKpis {
  entered_today: number;          // jobs whose created_et_date === today (ET), archived included
  entered_week: number;           // current ET week Mon–Sun, independent of from/to
  bdft_week: number;              // Σ total_bdft (null → 0) over entered_week jobs, rounded to whole bdft
  attention_jobs: number;         // distinct job_ids across attention[] (incl. schedule_changed)
  schedule_gaps: number;          // ord-dash-06: = to_enter.length (name kept so existing readers don't break)
}

/** ord-dash-06: one invoice on the schedule sheet (this + next week's tabs) with no job on the platform. */
export interface ToEnterItem {
  invoice_number: string;
  customer: string | null;
  ship_date: string;            // YYYY-MM-DD (earliest across that invoice's sheet rows)
  load_count: number | null;    // sum across that invoice's rows in range (multi-row invoices, e.g. 4615 on two days)
  carrier: string | null;
  delivery_time: string | null; // first row's sheet text
  total_bdft: number | null;    // sum, null when every row is blank
  location: string | null;
  sheet_status: string | null;
  first_seen_at: string;        // MIN(schedule_rows.created_at), raw UTC
  days: string[];               // distinct ship dates, ascending (shows "Wed 12/2 + Thu 12/3")
}

/** ord-dash-05: which date `recent` is windowed on. entered = created_at ET date (default); ship = ship_date. */
export type DeskBasis = "entered" | "ship";

export interface DeskResponse {
  ok: true;
  today: string;                  // ET YYYY-MM-DD
  range: { from: string; to: string; basis: DeskBasis };
  kpis: DeskKpis;
  recent: DeskRecentRow[];        // entered: newest first by created_at; ship: ship_date asc, then invoice
  attention: AttentionItem[];     // ord-dash-06: never contains schedule_gap items
  to_enter: ToEnterItem[];        // ord-dash-06: ship_date asc, then sheet sort_order, then invoice
  sheet_synced_at: string | null; // ord-dash-06: MAX(schedule_rows.last_seen_at), raw UTC; null when the table is empty
}
