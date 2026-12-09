"use client";
// src/components/board/useCutListPdf.ts
// lgx-c-04 — the cut-list PDF build + blob-URL ownership from the order panel's old inline cut-list viewer (jbr-01, deleted).
// Builds while `job` is non-null (the caller passes null while its viewer is closed) and rebuilds when
// `includeChunks` changes; each blob URL is revoked when it's replaced or the caller unmounts.
import { useEffect, useRef, useState } from "react";
import { buildCutListPdf, type CutListJob } from "@/lib/cutList";

export function useCutListPdf(job: CutListJob | null, includeChunks: boolean) {
  const [state, setState] = useState<{ src: string | null; loading: boolean; error: string | null }>({
    src: null,
    loading: false,
    error: null,
  });
  // The job object is rebuilt every render ({ ...job, line_items }); read it from a ref so only
  // opening and the chunk toggle trigger a build.
  const jobRef = useRef(job);
  jobRef.current = job;
  const active = job !== null;

  useEffect(() => {
    const current = jobRef.current;
    if (!active || !current) {
      setState({ src: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    setState({ src: null, loading: true, error: null });
    buildCutListPdf(current, { includeChunkBreakdown: includeChunks })
      .then((bytes) => {
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
        setState({ src: url, loading: false, error: null });
      })
      .catch((e) => {
        if (cancelled) return;
        console.error("Cut list PDF failed:", e);
        setState({ src: null, loading: false, error: "Couldn't generate the cut list. Please try again." });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [active, includeChunks]);

  return state;
}
