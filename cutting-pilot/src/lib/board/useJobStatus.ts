"use client";
// src/lib/board/useJobStatus.ts
// jbr-01 — the board's instant status save, lifted out of JobQuickEdit so the order panel's status
// chip and the popup's select share it: PUT /v2/api/board/:id with { status } only, optimistic,
// reverts and surfaces the server's error on failure.
import { useEffect, useState } from "react";

interface UseJobStatusArgs {
  jobId: string;
  status: string;
  canChangeStatus: boolean;
  onSaved: (status: string) => void;
}

export function useJobStatus({ jobId, status, canChangeStatus, onSaved }: UseJobStatusArgs) {
  const [value, setValue] = useState(status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(status);
  }, [status]);

  const statusLocked = status === "loading" || status === "shipped";
  const disabled = statusLocked || !canChangeStatus;
  const lockedReason = statusLocked
    ? "Loading/shipped jobs can't be changed from the board."
    : !canChangeStatus
      ? "You don't have permission to change job status."
      : undefined;

  async function changeStatus(next: string) {
    setValue(next);
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/v2/api/board/${jobId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setValue(status);
        setError(data.error || "Couldn't save. Try again.");
        return;
      }
      onSaved(next);
    } catch {
      setValue(status);
      setError("Network error — couldn't reach the server.");
    } finally {
      setSaving(false);
    }
  }

  return { value, saving, error, disabled, lockedReason, changeStatus };
}
