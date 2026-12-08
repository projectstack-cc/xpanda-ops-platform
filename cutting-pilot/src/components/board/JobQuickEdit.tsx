"use client";
// src/components/board/JobQuickEdit.tsx
// jb-14 — "Status & crew" block for OrderDetailModal's optional `quickEdit` (the board itself uses
// OrderPanel since jbr-01). Status saves instantly via
// PUT /v2/api/board/:id with { status } only (optimistic, reverts + shows the server's error on
// failure); people and shifts reuse the order panel's chip components. Still renders read-only when
// the user has no edit rights, so a supervisor with the wrong role sees why instead of nothing.
import JobAssigneeChips, { type AssignableUser } from "./JobAssigneeChips";
import JobShiftChips from "./JobShiftChips";
import { statusOptionsFor } from "@/lib/board/statusOptions";
import { useJobStatus } from "@/lib/board/useJobStatus";

interface JobQuickEditProps {
  jobId: string;
  status: string;
  assignableUsers: AssignableUser[];
  canManage: boolean;
  canChangeStatus: boolean;
  onChanged: (patch: { status?: string }) => void;
}

export default function JobQuickEdit({ jobId, status, assignableUsers, canManage, canChangeStatus, onChanged }: JobQuickEditProps) {
  const { value, saving, error, disabled, lockedReason, changeStatus } = useJobStatus({
    jobId,
    status,
    canChangeStatus,
    onSaved: (next) => onChanged({ status: next }),
  });

  return (
    <div className="rounded-lg border border-[var(--card-border)] p-3 text-sm space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">Status &amp; crew</div>

      <label className="block">
        <span className="flex items-center gap-2 text-xs font-semibold text-muted mb-1">
          Status
          {saving && <span className="font-normal">Saving…</span>}
        </span>
        <select
          value={value}
          onChange={(e) => changeStatus(e.target.value)}
          disabled={disabled || saving}
          title={lockedReason}
          className={`w-full sm:w-64 min-h-[44px] rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] text-text text-sm px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
        >
          {statusOptionsFor(status).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      {error && <p className="text-xs text-[var(--warn-text)]">{error}</p>}

      <JobAssigneeChips jobId={jobId} assignableUsers={assignableUsers} canManage={canManage} onChanged={() => onChanged({})} />
      <JobShiftChips jobId={jobId} canManage={canManage} />
    </div>
  );
}
