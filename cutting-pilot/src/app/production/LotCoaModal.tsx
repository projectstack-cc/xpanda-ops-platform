"use client";
// coa-02: the supplier COAs on file for one bead lot (GET /v2/api/production/coa?lot_id=), with a link to
// each PDF. Opened from a lot row in the Bead view; anyone who can see the view can open it.
import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import type { BeadLotRow } from "@/lib/productionSilos";
import { BTN_GHOST, FormError, type DescribeError } from "./ui";

interface CoaRow {
  file_id: string;
  delivery_no: string;
  page_no: number;
  bags: number;
  pentane_pct: number | null;
  moisture_pct: number | null;
}

interface Props {
  lot: BeadLotRow | null;
  onClose: () => void;
  describeError: DescribeError;
}

const pct = (n: number | null) => (n === null ? "—" : `${n}%`);

export default function LotCoaModal({ lot, onClose, describeError }: Props) {
  const { t } = useLang();
  const [coas, setCoas] = useState<CoaRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lotId = lot?.id;

  useEffect(() => {
    if (!lotId) return;
    let cancelled = false;
    setCoas(null);
    setError(null);
    fetch(`/v2/api/production/coa?lot_id=${encodeURIComponent(lotId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.ok) setCoas(d.coas);
        else setError(describeError(d.error, "production.coa.loadFailed"));
      })
      .catch(() => {
        if (!cancelled) setError(t("production.error.networkError"));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotId]);

  if (!lot) return null;

  return (
    <Modal isOpen onClose={onClose} title={`COA — ${lot.lot_no}`} size="lg">
      {error ? (
        <FormError message={error} />
      ) : !coas ? (
        <div className="h-16 rounded bg-[var(--ghost-bg)] animate-pulse motion-reduce:animate-none" />
      ) : coas.length === 0 ? (
        <p className="text-sm text-muted">{t("production.coa.none")}</p>
      ) : (
        <ul className="space-y-2">
          {coas.map((c) => (
            <li
              key={`${c.file_id}-${c.page_no}`}
              className="border border-border rounded p-3 flex flex-wrap items-center justify-between gap-3"
            >
              <dl className="flex flex-wrap gap-x-5 gap-y-2">
                {[
                  ["production.coa.deliveryNo", c.delivery_no],
                  ["production.bead.bags", String(c.bags)],
                  ["production.coa.pentane", pct(c.pentane_pct)],
                  ["production.coa.moisture", pct(c.moisture_pct)],
                ].map(([key, value]) => (
                  <div key={key}>
                    <dt className="text-xs font-semibold text-muted">{t(key)}</dt>
                    <dd className="text-sm text-text font-mono tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <a
                href={`/v2/api/production/coa/${c.file_id}/file#page=${c.page_no}`}
                target="_blank"
                rel="noopener noreferrer"
                className={BTN_GHOST + " inline-flex items-center gap-2"}
              >
                <ExternalLink size={16} aria-hidden="true" />
                {t("production.coa.openPdf")}
              </a>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
