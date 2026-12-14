// src/lib/logistics/shipmentList.ts — home-02 extraction (no behaviour change)
// The /v2/logistics shipment list's SQL pieces, moved verbatim out of app/api/shipments/route.ts so the manager home
// (GET /v2/api/home/manager) reads today's/tomorrow's shipments through exactly the same SELECT, archived rule and
// per-load ship-day expansion as the logistics list.
import type { D1Database } from "@cloudflare/workers-types";
import type { LoadDayRow } from "./splitDays";
import { openDeliveryIssueSql } from "./driverTrack";

// archived-hide-01: a job archived before departure (QB void, cancelled order) drops off the board;
// shipped-then-archived jobs stay visible so delivered history is intact. NOT EXISTS (not j.archived_at)
// so it works in the list query (joins jobs j), the stats query and loadsSubquery (which don't).
export const NOT_ARCHIVED_PREDEPARTURE =
  "(shipments.status IN ('in_transit','delivered') OR NOT EXISTS (SELECT 1 FROM jobs ja WHERE ja.id = shipments.job_id AND ja.archived_at IS NOT NULL))";

// split-days-01: non-archived per-load ship days for a set of jobs, grouped by job_id. Chunked to stay under
// D1's bind-parameter limit.
export async function loadDaysByJob(DB: D1Database, jobIds: string[]): Promise<Map<string, LoadDayRow[]>> {
  const out = new Map<string, LoadDayRow[]>();
  const CHUNK = 90;
  for (let i = 0; i < jobIds.length; i += CHUNK) {
    const chunk = jobIds.slice(i, i + CHUNK);
    if (!chunk.length) continue;
    const res = await DB.prepare(
      `SELECT job_id, load_number, ship_date FROM loading_assignments
        WHERE loading_status <> 'archived' AND job_id IN (${chunk.map(() => "?").join(",")})`
    )
      .bind(...chunk)
      .all<LoadDayRow>();
    for (const r of res.results ?? []) {
      const list = out.get(r.job_id) ?? [];
      list.push(r);
      out.set(r.job_id, list);
    }
  }
  return out;
}

// split-days-01: list SELECT shared by the main list query and the tile's current-week query.
export function listSelect(whereSql: string): string {
  // shipments.* already carries delivered_at (typed on ShipmentListItem since carrier-03).
  // dlv-04: delivery_time_changed = a sheet-driven delivery-time change nobody has acknowledged yet —
  // a correlated EXISTS, never a join (a join on job_load_times would multiply rows per load).
  // trk-03: delivery_issue_open = a driver delivery report on the order that's refused / partial / damaged and not
  // yet acknowledged (the "Delivery problem" chip) — also a correlated EXISTS.
  return `SELECT shipments.*, j.invoice_number,
                j.ship_to_street, j.ship_to_city, j.ship_to_state, j.ship_to_zip,
                j.trailer_group_id,
                j.trailer_stop,
                j.loading_sheet_printed_at, j.loading_sheet_printed_by,
                (SELECT COUNT(*) FROM bols b WHERE b.job_id = shipments.job_id) AS bol_count,
                EXISTS (SELECT 1 FROM bols b
                         WHERE b.job_id = shipments.job_id
                           AND (b.signed_bol_photo_key IS NOT NULL
                                OR EXISTS (SELECT 1 FROM bol_documents d WHERE d.bol_id = b.id))) AS has_signed_bol,
                (SELECT group_concat(t, ', ') FROM (
                   SELECT la.trailer_number AS t FROM loading_assignments la
                    WHERE la.job_id = shipments.job_id AND la.loading_status <> 'archived'
                      AND TRIM(COALESCE(la.trailer_number, '')) <> ''
                    ORDER BY la.load_number ASC)) AS trailer_numbers,
                (LOWER(TRIM(COALESCE(j.method, ''))) = 'customer pickup') AS is_customer_pickup,
                (SELECT COALESCE(SUM(cc.fee_amount_cents), 0) FROM carrier_charges cc WHERE cc.job_id = shipments.job_id) AS carrier_charges_total_cents,
                (SELECT COUNT(*) FROM carrier_charges cc WHERE cc.job_id = shipments.job_id) AS carrier_charges_count,
                EXISTS (SELECT 1 FROM delivery_reports dr
                         WHERE dr.job_id = shipments.job_id AND ${openDeliveryIssueSql("dr.")}) AS delivery_issue_open,
                EXISTS (SELECT 1 FROM job_load_times t
                         WHERE t.job_id = shipments.job_id AND t.changed_at IS NOT NULL AND t.change_acked_at IS NULL) AS delivery_time_changed
           FROM shipments
           LEFT JOIN jobs j ON j.id = shipments.job_id
          WHERE ${whereSql}
          ORDER BY (shipments.ship_date IS NULL OR shipments.ship_date = ''),
                   shipments.ship_date ASC, shipments.created_at ASC`;
}
