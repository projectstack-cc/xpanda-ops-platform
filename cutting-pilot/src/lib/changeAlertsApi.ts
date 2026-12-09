// src/lib/changeAlertsApi.ts
// chg-01: shared bits of /v2/api/change-alerts (list, per-job, ack). The recording side lives in
// lib/changeAlerts.ts. Middleware lets `jobs` or `logistics.dashboard` through (PATTERN_PERMISSION_MAP);
// the handlers re-check here, and narrow each ack to its team's key. Admins pass everything.
import type { NextRequest } from "next/server";
import { ON_SCHEDULE_STATUSES } from "@/lib/changeAlerts";

export type Team = "production" | "logistics";
export const TEAMS: Team[] = ["production", "logistics"];

function perms(request: NextRequest): Record<string, { view?: boolean; edit?: boolean }> {
  try { return JSON.parse(request.headers.get("X-User-Permissions") || "{}") || {}; } catch { return {}; }
}
const isAdmin = (request: NextRequest) => request.headers.get("X-User-Is-Admin") === "1";

/** GET: `jobs` view OR `logistics.dashboard` view (either team's list is read-only for both). */
export function canReadAlerts(request: NextRequest): boolean {
  if (isAdmin(request)) return true;
  const p = perms(request);
  return !!(p["jobs"]?.view || p["jobs"]?.edit || p["logistics.dashboard"]?.view || p["logistics.dashboard"]?.edit);
}

/** The key an ack needs: production/lines → jobs; logistics/lines → logistics.dashboard; logistics/bol → logistics.bol. */
export function ackKey(team: Team, kind: "lines" | "bol"): string {
  if (team === "production") return "jobs";
  return kind === "bol" ? "logistics.bol" : "logistics.dashboard";
}
export function canAck(request: NextRequest, team: Team, kind: "lines" | "bol"): boolean {
  if (isAdmin(request)) return true;
  return !!perms(request)[ackKey(team, kind)]?.edit;
}

export const ON_SCHEDULE_SQL = `j.archived_at IS NULL AND j.status IN (${Array.from(ON_SCHEDULE_STATUSES).map((s) => `'${s}'`).join(", ")})`;

/** Open rows for a team (production sees `lines` only; ack_production_* stays NULL forever on `bol` rows). */
export function openFilterSql(team: Team): string {
  return team === "production"
    ? "a.kind = 'lines' AND a.ack_production_at IS NULL"
    : "a.ack_logistics_at IS NULL";
}
export function ackedFilterSql(team: Team): string {
  return team === "production"
    ? "a.kind = 'lines' AND a.ack_production_at IS NOT NULL"
    : "a.ack_logistics_at IS NOT NULL";
}

export const ALERT_COLUMNS = `a.id, a.job_id, a.kind, a.source, a.load_number, a.summary, a.created_at,
  COALESCE(NULLIF(u.display_name, ''), u.username) AS created_by_name`;

export interface AlertRow {
  id: string;
  job_id: string;
  kind: "lines" | "bol";
  source: string;
  load_number: number | null;
  summary: string;
  created_at: string;
  created_by_name: string | null;
}

export function publicAlert(r: AlertRow) {
  return {
    id: r.id, kind: r.kind, source: r.source, load_number: r.load_number,
    summary: r.summary, created_at: r.created_at, created_by_name: r.created_by_name ?? null,
  };
}

export function parseTeam(v: string | null): Team | null {
  return v === "production" || v === "logistics" ? v : null;
}
