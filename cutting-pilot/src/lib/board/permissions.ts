// src/lib/board/permissions.ts
// jbr-02 — what a user may change on a board order, in one place. Shared by the order panel, the
// board and OrderEditModal; the expressions are the ones OrderEditModal used inline (admin-07 /
// board-prints-02 / jb-05). Each flag mirrors the server gate of the route it writes through, so the
// UI only offers what the server will accept. Admins pass everything.

export type PermissionMap = Record<string, { view?: boolean; edit?: boolean }>;

export interface BoardPermissions {
  /** Assign people and shifts (legacy assignments + /v2/api/orders/:id/shifts). */
  canManageCrew: boolean;
  /** Change status (PUT /v2/api/board/:id and /v2/api/orders/:id both check `jobs.status`). */
  canChangeStatus: boolean;
  /** Ship date, notes, priority — PUT /v2/api/board/:id, gated on `jobs` by middleware. */
  canEditSchedule: boolean;
  /** Lines, ship-to, contact, carrier, loads, delivery time, instructions — PUT /v2/api/orders/:id, gated on `orders`. */
  canEditOrder: boolean;
  /** Upload / delete prints — /v2/api/board/:id/prints, gated on `jobs`. */
  canEditPrints: boolean;
  /** Trailer group, floor stock, chunk plan (as in OrderEditModal). */
  canEditJob: boolean;
  /** Delete the order and switch offload zones (legacy DELETE /api/jobs rule). */
  canDeleteOrder: boolean;
}

export function boardPermissions(isAdmin: boolean, permissions: PermissionMap = {}): BoardPermissions {
  const edit = (key: string) => isAdmin || !!permissions[key]?.edit;
  return {
    canManageCrew: edit("jobs.manage"),
    canChangeStatus: edit("jobs.status"),
    canEditSchedule: edit("jobs"),
    canEditOrder: edit("orders"),
    canEditPrints: edit("jobs"),
    canEditJob: edit("jobs.archive"),
    canDeleteOrder: edit("jobs.archive"),
  };
}
