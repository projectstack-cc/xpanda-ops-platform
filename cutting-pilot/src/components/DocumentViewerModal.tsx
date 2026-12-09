"use client";
// src/components/DocumentViewerModal.tsx
// lgx-c-04 — a big document viewer: Modal size="xl" (BolViewerModal's size) around the shared PdfViewer,
// whose height follows the viewport (max(360, innerHeight − 220) px, recomputed on resize). Used by the
// Job Board order panel (packing slip, cut list) and the logistics shipment panel (packing slip):
// inside a 440px panel the inline viewers were too small to read. Mount it as a sibling of SidePanel
// so it stacks above the panel's phone overlay. `src` null = still being prepared.
import { useEffect, useState, type ReactNode } from "react";
import Modal from "@/components/Modal";
import PdfViewer from "@/components/PdfViewer";

const viewerHeight = () => (typeof window === "undefined" ? 600 : Math.max(360, window.innerHeight - 220));

interface DocumentViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  src: string | null;
  filename: string;
  /** Optional controls above the viewer (the cut list's chunk toggle, a status line). */
  toolbar?: ReactNode;
}

export default function DocumentViewerModal({ isOpen, onClose, title, src, filename, toolbar }: DocumentViewerModalProps) {
  const [height, setHeight] = useState(viewerHeight);

  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => setHeight(viewerHeight());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isOpen]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="xl">
      {toolbar}
      {src ? (
        <PdfViewer src={src} filename={filename} title={title} height={height} />
      ) : (
        <p className="text-sm text-muted py-6 text-center">Preparing {title.toLowerCase()}…</p>
      )}
    </Modal>
  );
}
