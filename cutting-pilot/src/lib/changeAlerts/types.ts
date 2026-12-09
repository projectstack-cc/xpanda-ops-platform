// src/lib/changeAlerts/types.ts
// chg-02: client-side shapes of chg-01's /v2/api/change-alerts responses (see app/api/change-alerts/*).
// One home for the Job Board (team=production) and logistics (chg-03, team=logistics).

export type ChangeTeam = "production" | "logistics";
export type AlertKind = "lines" | "bol";

/** One alert as GET /v2/api/change-alerts returns it (no detail). */
export interface Alert {
  id: string;
  kind: AlertKind;
  source: string;
  load_number: number | null;
  summary: string;
  created_at: string;
  created_by_name: string | null;
}

/** One job's open alerts in the list response, newest first. */
export interface JobAlerts {
  job_id: string;
  invoice_number: string | null;
  customer: string | null;
  ship_date: string | null;
  latest_at: string;
  lines: Alert[];
  bol: Alert[];
}

// detail_json shapes (lib/changeAlerts.ts): a lines diff, a shipping diff, or a per-BOL from → to.
export interface LineBrief {
  label: string;
  part_number: string;
  description: string;
  quantity: number;
  dimensions: string;
  density: string;
}
export interface LinesDiffDetail {
  added: LineBrief[];
  removed: LineBrief[];
  changed: { label: string; fields: Record<string, [string | number, string | number]> }[];
}
export interface ShippingDetail {
  carrier?: [string, string];
  address?: { from: Record<string, string>; to: Record<string, string> };
  load_count?: [number, number];
}
export type AlertDetail =
  | { lines: LinesDiffDetail }
  | { shipping: ShippingDetail }
  // chg-03 load_carrier_edit
  | { carrier: [string, string] }
  // per-BOL syncs (chg-01), board_ship_date (strings) and load-times edits ({ date, minutes }) (chg-03)
  | { bol_id?: string; bol_number?: string | null; from?: unknown; to?: unknown }
  | null;

/** GET /v2/api/change-alerts/:jobId — open rows (with detail). */
export interface DetailedAlert extends Alert {
  detail: AlertDetail;
}
/** GET /v2/api/change-alerts/:jobId?history=1 — acknowledged rows. */
export interface AckedAlert extends DetailedAlert {
  acknowledged_at: string;
  acknowledged_by_name: string | null;
}

/** chg-03: the logistics chip / banner tag for a job — "bol" outranks "lines"; null = nothing open. */
export function changeMarkOf(j: JobAlerts | undefined): "bol" | "lines" | null {
  if (!j) return null;
  if (j.bol.length) return "bol";
  return j.lines.length ? "lines" : null;
}

/** All of a job's open alerts for a team (lines + bol), newest first. */
export function openAlertsOf(j: JobAlerts): Alert[] {
  return [...j.lines, ...j.bol].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
}

/** "just now", "12 min ago", "3 h ago", "2 d ago". */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
