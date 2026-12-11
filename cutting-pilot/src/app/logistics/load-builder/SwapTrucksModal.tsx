"use client";
// src/app/logistics/load-builder/SwapTrucksModal.tsx
// ts-02: the Results tab's "Swap trucks" modal. Pick Truck A and Truck B, see each one's pieces
// (buildPiecesTable — the same table the loading diagram prints), confirm. Presentational only:
// LoadPlanView owns the fetch (POST /v2/api/bols/swap-loads, ts-01), the plan swap and the save.
// Shared Modal: closes via X or Cancel only (both off while busy). Tokens only; controls >= 44px.
import { useEffect, useMemo, useState } from "react";
import Modal from "@/components/Modal";
import { buildPiecesTable } from "@/lib/loadingDiagramPdf";
import type { PackSku, PackTrailer } from "@/lib/packEngine";
import { BTN_GHOST, BTN_PRIMARY, SELECT } from "./loadBuilderUi";

interface SwapTrucksModalProps {
  isOpen: boolean;
  trailers: PackTrailer[];
  skus: PackSku[];
  zoned: boolean;
  linkedToOrder: boolean;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (a: number, b: number) => void;
}

export default function SwapTrucksModal(p: SwapTrucksModalProps) {
  const count = p.trailers.length;
  const [a, setA] = useState(0);
  const [b, setB] = useState(Math.max(0, count - 1));

  // Defaults (Truck 1 ↔ last truck) each time the modal opens.
  useEffect(() => {
    if (!p.isOpen) return;
    setA(0);
    setB(Math.max(0, count - 1));
  }, [p.isOpen, count]);

  const tables = useMemo(() => p.trailers.map((t) => buildPiecesTable(t, p.skus)), [p.trailers, p.skus]);
  const piecesOf = (i: number) => (tables[i] ?? []).reduce((s, r) => s + r.pieces, 0);

  const same = a === b;
  const valid = !same && a >= 0 && b >= 0 && a < count && b < count;

  const picker = (label: string, value: number, onChange: (v: number) => void) => (
    <div className="flex-1 min-w-0 space-y-2">
      <label className="block text-sm font-semibold text-text">
        {label}
        <select
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          disabled={p.busy}
          className={`${SELECT} mt-1 w-full`}
        >
          {p.trailers.map((_, i) => (
            <option key={i} value={i}>
              Truck {i + 1} — {piecesOf(i)} pcs
            </option>
          ))}
        </select>
      </label>
      <ul className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-text space-y-0.5">
        {(tables[value] ?? []).length === 0 ? (
          <li className="text-muted">No pieces</li>
        ) : (
          (tables[value] ?? []).map((r) => (
            <li key={r.skuId} className="break-words">
              {r.pieces} × {r.name}
            </li>
          ))
        )}
      </ul>
    </div>
  );

  return (
    <Modal isOpen={p.isOpen} onClose={p.onCancel} title="Swap trucks" size="lg" dismissible={!p.busy}>
      <div className="flex flex-col sm:flex-row gap-4">
        {picker("Truck A", a, setA)}
        {picker("Truck B", b, setB)}
      </div>

      {same ? (
        <p className="text-sm text-muted">Pick two different trucks.</p>
      ) : (
        valid && (
          <p className="text-sm text-text">
            Truck {a + 1} gets Truck {b + 1}&apos;s freight ({piecesOf(b)} pcs) and Truck {b + 1} gets Truck {a + 1}&apos;s ({piecesOf(a)} pcs).
            Delivery times, carriers and BOL #s stay with each truck.
          </p>
        )
      )}

      {p.zoned && (
        <p role="note" className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2 text-sm text-[var(--warn-text)]">
          Truck order follows delivery order on zoned loads. Swapping puts zones out of order.
        </p>
      )}
      {p.linkedToOrder && (
        <p className="text-sm text-muted">Both trucks&apos; BOLs are updated too. If they were already sent to the carrier, resend them.</p>
      )}
      {p.error && (
        <p role="alert" className="text-sm font-medium text-[var(--danger-bg)]">
          {p.error}
        </p>
      )}

      <div className="flex flex-col sm:flex-row-reverse gap-2">
        <button type="button" onClick={() => p.onConfirm(a, b)} disabled={!valid || p.busy} className={BTN_PRIMARY}>
          {p.busy ? "Swapping…" : "Swap trucks"}
        </button>
        <button type="button" onClick={p.onCancel} disabled={p.busy} className={BTN_GHOST}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
