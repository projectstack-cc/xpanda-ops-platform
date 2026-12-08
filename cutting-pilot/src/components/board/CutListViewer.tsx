"use client";
// src/components/board/CutListViewer.tsx
// jbr-01 — collapsible cut-list viewer for the order panel (logic copied from OrderDetailModal, which
// the schedule and Orders desks still use). Builds the PDF lazily on first open and owns its blob URL.
// `includeChunks` is the caller's, because the panel's Print cut list button uses the same choice.
// Mount it keyed per order.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import CutListChunkToggle from "@/components/CutListChunkToggle";
import PdfViewer from "@/components/PdfViewer";
import { buildCutListPdf, type CutListJob } from "@/lib/cutList";

interface CutListViewerProps {
  job: CutListJob;
  includeChunks: boolean;
  onIncludeChunksChange: (next: boolean) => void;
}

export default function CutListViewer({ job, includeChunks, onIncludeChunksChange }: CutListViewerProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  function revoke() {
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    blobUrlRef.current = null;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revoke();
    };
  }, []);

  // `include` is passed explicitly so the checkbox can rebuild with the value it just set (cutlist-01).
  async function build(include: boolean) {
    setLoading(true);
    setError(null);
    try {
      const bytes = await buildCutListPdf(job, { includeChunkBreakdown: include });
      if (!mountedRef.current) return;
      revoke();
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      blobUrlRef.current = url;
      setSrc(url);
    } catch (e) {
      console.error("Cut list PDF failed:", e);
      setError("Couldn't generate the cut list. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleToggle() {
    const opening = !open;
    setOpen(opening);
    if (opening && !src) void build(includeChunks);
  }

  function handleIncludeChange(next: boolean) {
    onIncludeChunksChange(next);
    revoke();
    setSrc(null);
    if (open) void build(next);
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={handleToggle}
        disabled={loading}
        className="flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[var(--link)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown size={16} className="shrink-0" aria-hidden="true" />
        ) : (
          <ChevronRight size={16} className="shrink-0" aria-hidden="true" />
        )}
        {loading ? "Generating cut list…" : "Cut list"}
      </button>
      {job.hb_chunk_breakdown && (
        <CutListChunkToggle checked={includeChunks} onChange={handleIncludeChange} disabled={loading} />
      )}
      {open && src && <PdfViewer src={src} filename={`cut-list-${job.invoice_number || job.id}.pdf`} title="Cut list" />}
      {error && <p className="text-sm text-[var(--warn-text)]">{error}</p>}
    </div>
  );
}
