"use client";
// src/components/skeleton/useShowSkeleton.ts — skel-01
// True only once `pending` has stayed true for `delayMs`. A fast response never flashes a skeleton:
// the area stays blank for up to `delayMs`, then the content appears.
import { useEffect, useState } from "react";

export function useShowSkeleton(pending: boolean, delayMs = 200): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!pending) {
      setElapsed(false);
      return;
    }
    const t = setTimeout(() => setElapsed(true), delayMs);
    return () => clearTimeout(t);
  }, [pending, delayMs]);
  return pending && elapsed;
}
