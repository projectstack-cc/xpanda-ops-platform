"use client";
// src/lib/changeAlerts/useChangeAlerts.ts
// chg-02: open change warnings for one team, polled. The Job Board uses team="production"; chg-03's
// logistics banner reuses it with team="logistics".
// Fetches on mount, every 60 s while the tab is visible (paused while hidden), and again when the tab
// comes back. A failed fetch keeps the last good data (no toast); `error` says why.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeTeam, JobAlerts } from "./types";

export type { Alert, JobAlerts, ChangeTeam, DetailedAlert, AckedAlert, AlertDetail } from "./types";

export const CHANGE_ALERTS_POLL_MS = 60_000;

export function useChangeAlerts(team: ChangeTeam) {
  const [jobs, setJobs] = useState<JobAlerts[]>([]);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await fetch(`/v2/api/change-alerts?team=${team}`, { cache: "no-store" });
      const json = await res.json();
      if (mine !== seq.current) return; // a newer fetch started; let it win
      if (!res.ok || !json.ok) {
        setError(json.error || "Couldn't load change warnings.");
        return;
      }
      setError(null);
      setJobs(Array.isArray(json.jobs) ? json.jobs : []);
    } catch {
      if (mine === seq.current) setError("Network error — couldn't load change warnings.");
    }
  }, [team]);

  useEffect(() => {
    let timer: number | null = null;
    const start = () => {
      if (timer === null) timer = window.setInterval(() => void refresh(), CHANGE_ALERTS_POLL_MS);
    };
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refresh();
        start();
      } else {
        stop();
      }
    };
    void refresh();
    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  const byJobId = useMemo(() => new Map(jobs.map((j) => [j.job_id, j])), [jobs]);
  return { jobs, byJobId, refresh, error };
}
