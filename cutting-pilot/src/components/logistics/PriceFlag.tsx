"use client";
// src/components/logistics/PriceFlag.tsx
// pflag-02: out-of-range price flag UI for Invoice Analytics — the per-row badge and the
// "Price outliers" review panel (reason + note per flagged line). Data comes from the
// `priceFlag` field pflag-01 attaches to every InvoiceResult line.
import { useState } from "react";
import InfoTip from "@/components/InfoTip";
import { FLAG_REASONS, FLAG_REASON_LABEL, type PriceFlagInfo, type FlagReason } from "@/lib/logistics/priceFlag";

export interface FlaggableLine {
  invoiceNumber?: string;
  lineNo: number;
  shipDate: string | null;
  poText: string;
  bolNumbers: string[];
  shipTo: { city: string; state: string; zip: string } | null;
  miles: number | null;
  amount: number;
  priceFlag?: PriceFlagInfo | null;
}

const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money0 = (n: number) => `$${Math.round(n).toLocaleString()}`;

function deltaText(amount: number, pf: PriceFlagInfo): string {
  if (pf.expected == null || pf.expected <= 0) return pf.flag === "over" ? "▲ over" : "▼ under";
  const diff = amount - pf.expected;
  const pct = Math.round((Math.abs(diff) / pf.expected) * 100);
  return `${diff > 0 ? "▲ +" : "▼ −"}${money0(Math.abs(diff))} (${pct}%)`;
}

function basisText(pf: PriceFlagInfo): string {
  if (pf.expected == null) return "";
  return pf.basis === "zip"
    ? `vs this ZIP's normal ${money0(pf.expected)}`
    : `vs similar distance ~${money0(pf.expected)}`;
}

export function PriceFlagBadge({ amount, priceFlag }: { amount: number; priceFlag?: PriceFlagInfo | null }) {
  if (!priceFlag) return <span className="text-muted">—</span>;
  const reviewedOk = priceFlag.reason === "ok";
  const cls = reviewedOk
    ? "bg-[var(--surface-2)] text-muted border border-[var(--card-border)]"
    : "bg-[var(--warn-bg)] text-[var(--warn-text)] border border-[var(--warn-border)]";
  const label = priceFlag.reason ? `${deltaText(amount, priceFlag)} · ${FLAG_REASON_LABEL[priceFlag.reason]}` : deltaText(amount, priceFlag);
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${cls}`}
      title={[basisText(priceFlag), priceFlag.note].filter(Boolean).join(" — ")}
    >
      {label}
    </span>
  );
}

export function PriceOutliersPanel({
  lines,
  invoiceNumber,
  onUpdated,
}: {
  lines: FlaggableLine[];
  invoiceNumber: string; // fallback when a line doesn't carry its own (Upload tab)
  onUpdated: (invoiceNumber: string, lineNo: number, priceFlag: PriceFlagInfo | null) => void;
}) {
  const flagged = lines.filter((l) => l.priceFlag);
  const open = flagged.filter((l) => !l.priceFlag?.reason).length;

  return (
    <div className="rounded-lg border border-[var(--card-border)] bg-surface p-4">
      <div className="flex items-center gap-1 mb-3">
        <h2 className="text-sm font-semibold text-text">Price outliers</h2>
        <InfoTip label="Lines billed far from that shipment's normal price — at least $100 and 10% off the same ZIP's usual charge, or $250 and 30% off similar-distance loads for a new ZIP. Usually detention, an accessorial fee, or a billing error. Flagged lines stay out of price averages unless marked Approved / OK." />
        {flagged.length > 0 && (
          <span className="ml-auto text-xs text-muted">
            {flagged.length} flagged · {open} need review
          </span>
        )}
      </div>
      {flagged.length === 0 ? (
        <p className="text-sm text-muted">No price outliers.</p>
      ) : (
        <ul className="space-y-3 text-sm">
          {flagged.map((l) => (
            <OutlierRow
              key={`${l.invoiceNumber ?? invoiceNumber}:${l.lineNo}`}
              line={l}
              invoiceNumber={l.invoiceNumber ?? invoiceNumber}
              onUpdated={onUpdated}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function OutlierRow({
  line,
  invoiceNumber,
  onUpdated,
}: {
  line: FlaggableLine;
  invoiceNumber: string;
  onUpdated: (invoiceNumber: string, lineNo: number, priceFlag: PriceFlagInfo | null) => void;
}) {
  const pf = line.priceFlag as PriceFlagInfo;
  const [reason, setReason] = useState<FlagReason | "">(pf.reason ?? "");
  const [note, setNote] = useState(pf.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = (pf.reason ?? "") !== reason || (pf.note ?? "") !== note;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/v2/api/logistics/price-flag", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceNumber, lineNo: line.lineNo, reason: reason || null, note }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        setError(body.error || "Could not save.");
        return;
      }
      onUpdated(invoiceNumber, line.lineNo, body.priceFlag ?? null);
    } catch (e: any) {
      setError(e?.message || "Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="border-b border-[var(--border-light)] last:border-0 pb-3 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium text-text">
          {invoiceNumber} · line {line.lineNo}
          {line.shipDate ? <span className="text-muted"> · {line.shipDate}</span> : null}
        </span>
        <PriceFlagBadge amount={line.amount} priceFlag={pf} />
      </div>
      <div className="text-muted mt-0.5">
        {line.poText || "—"}
        {line.shipTo ? ` · ${line.shipTo.city}, ${line.shipTo.state} ${line.shipTo.zip}` : ""}
      </div>
      <div className="text-text mt-0.5">
        Billed {money(line.amount)} <span className="text-muted">{basisText(pf)}</span>
      </div>
      <div className="no-print mt-2 flex flex-wrap items-center gap-2">
        <select
          aria-label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value as FlagReason | "")}
          className="min-h-[44px] rounded-md border border-[var(--input-border)] bg-surface text-text text-sm px-3"
        >
          <option value="">Needs review</option>
          {FLAG_REASONS.map((r) => (
            <option key={r} value={r}>
              {FLAG_REASON_LABEL[r]}
            </option>
          ))}
        </select>
        <input
          type="text"
          aria-label="Note"
          placeholder="Note (optional)"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="min-h-[44px] flex-1 min-w-[180px] rounded-md border border-[var(--input-border)] bg-surface text-text text-sm px-3"
        />
        <button
          type="button"
          onClick={save}
          disabled={!dirty || saving}
          className="min-h-[44px] px-4 rounded-md bg-[var(--brand)] text-white text-sm font-medium hover:bg-[var(--brand-hover)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {pf.reviewedBy && pf.reviewedAt && (
        <div className="text-xs text-muted mt-1">
          Reviewed by {pf.reviewedBy} · {new Date(pf.reviewedAt).toLocaleString()}
        </div>
      )}
      {error && <div className="text-xs text-[var(--warn-text)] mt-1">{error}</div>}
    </li>
  );
}
