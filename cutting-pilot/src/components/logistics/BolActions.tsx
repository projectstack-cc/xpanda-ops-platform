// src/components/logistics/BolActions.tsx
// lgx-rows-01: four icon-only row actions, ALWAYS rendered in fixed positions so the column never
// shifts: 1 Build Load · 2 Loading sheet · 3 Signed BOL · 4 View BOL (default) / Generate BOL (primary).
// An action that doesn't apply is grayed out (IconAction disabledReason) with the reason as its tooltip.
// View/Generate toggles on `bol_count > 0` (or `bol_number`).
// lgx-c-03: `labelled` (phone cards) lays the same four actions out as a row spanning the card --
// each button 44px tall and full cell width, with a short caption under it ("Build", "Sheet",
// "Signed", "BOL"), since the icons alone are hard to tell apart at that size. Same components,
// labels and disabled reasons; the captions are aria-hidden (each button keeps its aria-label).
import type { ReactNode } from "react";
import { Eye, FileCheck, FilePlus, Printer, Truck } from "lucide-react";
import type { ShipmentListItem } from "./types";
import IconAction from "./IconAction";
import LoadingSheetButton from "./LoadingSheetButton";
import SignedBolButton from "./SignedBolButton";

interface BolActionsProps {
  shipment: ShipmentListItem;
  onViewBol: (jobId: string) => void;
  onGenerateBol: (jobId: string) => void;
  /** lgx-c-03: phone-card layout (full-width 44px buttons with captions). */
  labelled?: boolean;
}

// Stretches whichever element IconAction renders (<a>, <button>, or the disabled <span>) to fill its cell.
const FILL =
  "w-full [&>a]:!w-full [&>a]:!h-11 [&>button]:!w-full [&>button]:!h-11 [&>span]:!w-full [&>span]:!h-11";

const NO_JOB = "No linked job";

export default function BolActions({ shipment, onViewBol, onGenerateBol, labelled = false }: BolActionsProps) {
  const hasBol = Number(shipment.bol_count || 0) > 0 || Boolean(shipment.bol_number);
  const jobId = shipment.job_id;
  const isCancelled = shipment.status === "cancelled";
  const isDelivered = shipment.status === "delivered";

  const buildLoadReason = !jobId ? NO_JOB : isDelivered ? "Already delivered" : isCancelled ? "Cancelled" : null;
  const loadingSheetReason = !jobId ? NO_JOB : isCancelled ? "Cancelled" : null;

  const build = (
    <IconAction
      icon={Truck}
      label="Open Load Builder"
      href={jobId ? `/v2/logistics/load-builder?job_id=${jobId}` : ""}
      disabledReason={buildLoadReason}
    />
  );
  const sheet = jobId ? (
    <LoadingSheetButton
      mode="order"
      jobId={jobId}
      disabledReason={loadingSheetReason}
      printedAt={shipment.loading_sheet_printed_at ?? null}
      printedBy={shipment.loading_sheet_printed_by ?? null}
    />
  ) : (
    <IconAction icon={Printer} label="Print loading sheet" disabledReason={NO_JOB} />
  );
  const signed = jobId ? (
    <SignedBolButton jobId={jobId} available={Boolean(shipment.has_signed_bol)} />
  ) : (
    <IconAction icon={FileCheck} label="View signed BOL" disabledReason={NO_JOB} />
  );
  const bol = hasBol ? (
    <IconAction
      icon={Eye}
      label="View Bill of Lading"
      disabledReason={!jobId ? NO_JOB : null}
      onClick={() => jobId && onViewBol(jobId)}
    />
  ) : (
    <IconAction
      icon={FilePlus}
      label="Generate Bill of Lading"
      variant="primary"
      disabledReason={!jobId ? NO_JOB : isCancelled ? "Cancelled" : null}
      onClick={() => jobId && onGenerateBol(jobId)}
    />
  );

  if (labelled) {
    const cell = (action: ReactNode, caption: string) => (
      <div className="flex min-w-0 flex-col items-center gap-0.5">
        <div className={FILL}>{action}</div>
        <span aria-hidden="true" className="text-[11px] leading-tight text-muted">
          {caption}
        </span>
      </div>
    );
    return (
      <div className="grid grid-cols-4 gap-2">
        {cell(build, "Build")}
        {cell(sheet, "Sheet")}
        {cell(signed, "Signed")}
        {cell(bol, "BOL")}
      </div>
    );
  }

  return (
    <div className="flex flex-nowrap items-center justify-end gap-1.5">
      {build}
      {sheet}
      {signed}
      {bol}
    </div>
  );
}
