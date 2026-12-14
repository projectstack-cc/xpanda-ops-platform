"use client";
// src/components/logistics/DeliveryReportsSection.tsx — trk-03
// The shipment panel's "Delivery" section: one block per load's driver delivery report (trk-01 delivery_reports):
// "Load 2 of 3 — Partial · Damaged", when it was recorded, damage notes, the driver's additional info, damage photo
// thumbnails (tap → PhotoGalleryModal, the panel's big photo viewer — PdfViewer-based DocumentViewerModal can't show JPEGs) and the order's signed BOL. An open issue
// (refused / partial / damaged, not acknowledged) gets an Acknowledge button for logistics.dashboard editors; after
// it, `onAcked` refreshes the list (chip) and the panel.
import { useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Section } from "@/components/panel/parts";
import PhotoGalleryModal from "@/components/loading/PhotoGalleryModal";
import { formatEtDateTime } from "@/lib/etDateTime";
import { deliveryOutcomeLabel } from "@/lib/logistics/driverTrack";
import SignedBolButton from "./SignedBolButton";
import type { DeliveryReport } from "./types";

export default function DeliveryReportsSection({
  reports,
  jobId,
  hasSignedBol,
  canAck,
  onAcked,
  sectionRef,
}: {
  reports: DeliveryReport[];
  jobId: string;
  hasSignedBol: boolean;
  canAck: boolean;
  onAcked: () => void;
  sectionRef: React.Ref<HTMLDivElement>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gallery, setGallery] = useState<{ urls: string[]; index: number } | null>(null);

  async function ack(id: string) {
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/v2/api/delivery-reports/${encodeURIComponent(id)}/ack`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setError(json.error || `HTTP ${res.status}`);
        return;
      }
      onAcked();
    } catch {
      setError("Network error — couldn't acknowledge.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div ref={sectionRef} className="scroll-mt-2" data-testid="delivery-section">
      <Section
        title="Delivery"
        action={
          <span className="flex items-center gap-2 text-sm">
            <SignedBolButton jobId={jobId} available={hasSignedBol} />
            <span aria-hidden="true">Signed BOL</span>
          </span>
        }
      >
        <ul className="space-y-3">
          {reports.map((r) => {
            const issue = r.accepted !== "yes" || r.damages;
            const loadLabel =
              r.load_number != null ? (r.load_count ? `Load ${r.load_number} of ${r.load_count}` : `Load ${r.load_number}`) : "Delivery";
            return (
              <li
                key={r.id}
                data-testid="delivery-report"
                data-open={r.open_issue ? "1" : "0"}
                className={`rounded-lg border p-3 space-y-1.5 ${
                  r.open_issue ? "border-[var(--danger-soft-border)] bg-[var(--danger-soft-bg)]" : "border-[var(--line)]"
                }`}
              >
                <div className="flex items-start gap-2">
                  {issue ? (
                    <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger-ink" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success-ink" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm font-semibold ${issue ? "text-danger-ink" : "text-text"}`}>
                      {loadLabel} — {deliveryOutcomeLabel(r)}
                    </p>
                    <p className="text-xs text-muted">
                      Driver QR · {formatEtDateTime(r.created_at)}
                      {r.bol_number ? ` · BOL #${r.bol_number}` : ""}
                    </p>
                  </div>
                </div>
                {r.damage_notes && (
                  <p className="text-sm whitespace-pre-line">
                    <span className="font-semibold">Damage: </span>
                    {r.damage_notes}
                  </p>
                )}
                {r.additional_info && (
                  <p className="text-sm whitespace-pre-line">
                    <span className="font-semibold">Driver notes: </span>
                    {r.additional_info}
                  </p>
                )}
                {r.photo_urls.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {r.photo_urls.map((u, i) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setGallery({ urls: r.photo_urls, index: i })}
                        className="rounded-md overflow-hidden border border-[var(--line)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                        aria-label={`Damage photo ${i + 1}`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={u} alt="" className="h-16 w-16 object-cover block" loading="lazy" />
                      </button>
                    ))}
                  </div>
                )}
                {r.open_issue && canAck && (
                  <button
                    type="button"
                    data-testid="delivery-ack"
                    disabled={busy === r.id}
                    onClick={() => void ack(r.id)}
                    className="mt-1 min-h-[36px] px-3 rounded-md border border-[var(--border)] bg-surface text-sm font-semibold disabled:opacity-50"
                  >
                    {busy === r.id ? "Acknowledging…" : "Acknowledge"}
                  </button>
                )}
                {r.open_issue && !canAck && (
                  <p className="text-xs text-muted">Ask a logistics dashboard editor to acknowledge.</p>
                )}
                {issue && r.ack_at && (
                  <p className="text-xs text-muted">
                    Acknowledged{r.ack_by ? ` by ${r.ack_by}` : ""} · {formatEtDateTime(r.ack_at)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        {error && <p className="text-sm text-danger-ink" role="alert">{error}</p>}
      </Section>
      {/* Portaled to <body>: inside the SidePanel it would be trapped under the panel's z-[45] on phones. */}
      {gallery &&
        createPortal(
          <PhotoGalleryModal
            jobId={jobId}
            onClose={() => setGallery(null)}
            photos={gallery.urls.map((u, i) => ({ id: u, filename: `Damage photo ${i + 1}`, uploaded_by: "Driver", created_at: null }))}
            imageSrc={(id) => id}
            startIndex={gallery.index}
            title="Damage photos"
          />,
          document.body
        )}
    </div>
  );
}
