// src/lib/board/permissions.selfcheck.ts
// Guarded dev self-check for permissions.ts (jbr-02). Same shape as statusOptions.selfcheck.ts: a
// results table and one exported run*SelfCheck() function. Not part of the production build path.
import { boardPermissions, type BoardPermissions, type PermissionMap } from "./permissions";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

const ALL_FALSE: BoardPermissions = {
  canManageCrew: false,
  canChangeStatus: false,
  canEditSchedule: false,
  canEditOrder: false,
  canEditPrints: false,
  canEditJob: false,
  canDeleteOrder: false,
};

export function runBoardPermissionsSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const eq = (name: string, actual: BoardPermissions, expected: BoardPermissions) => {
    for (const k of Object.keys(expected) as (keyof BoardPermissions)[]) {
      const pass = actual[k] === expected[k];
      results.push({ name: `${name}: ${k}`, pass, detail: pass ? undefined : `got ${actual[k]}, want ${expected[k]}` });
    }
  };
  const role = (p: PermissionMap) => boardPermissions(false, p);

  eq("admin", boardPermissions(true, {}), {
    canManageCrew: true,
    canChangeStatus: true,
    canEditSchedule: true,
    canEditOrder: true,
    canEditPrints: true,
    canEditJob: true,
    canDeleteOrder: true,
  });
  eq("jobs edit only", role({ jobs: { view: true, edit: true } }), { ...ALL_FALSE, canEditSchedule: true, canEditPrints: true });
  eq("orders edit only", role({ orders: { view: true, edit: true } }), { ...ALL_FALSE, canEditOrder: true });
  eq("jobs.archive edit only", role({ "jobs.archive": { view: true, edit: true } }), { ...ALL_FALSE, canEditJob: true, canDeleteOrder: true });
  eq("jobs.manage + jobs.status edit", role({ "jobs.manage": { edit: true }, "jobs.status": { edit: true } }), {
    ...ALL_FALSE,
    canManageCrew: true,
    canChangeStatus: true,
  });
  eq(
    "view-only",
    role({ jobs: { view: true }, orders: { view: true }, "jobs.archive": { view: true }, "jobs.manage": { view: true }, "jobs.status": { view: true } }),
    ALL_FALSE,
  );
  eq("no permissions", role({}), ALL_FALSE);

  return { pass: results.every((r) => r.pass), results };
}
