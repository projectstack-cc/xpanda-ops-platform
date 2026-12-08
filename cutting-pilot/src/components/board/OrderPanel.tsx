"use client";
// src/components/board/OrderPanel.tsx
// jbr-01 — the Job Board's order panel: replaces the row drop-down and the View modal on /v2/board.
// lg and up it docks as a 440px column beside the list (no scrim — the list stays usable); below lg it
// covers the screen at z-[45], under Modal's z-50, so the BOL viewer, edit and label modals stack above.
// Closes only from its own ✕ / Back button (modal-01). Reads GET /v2/api/board/:id once per mount and
// is keyed on jobId, so switching orders resets every viewer, modal and fetch.
// OrderDetailModal stays for the schedule desk and the Orders desk.
import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, FileText, Printer, Tag, X } from "lucide-react";
import PackingSlipViewer from "@/components/PackingSlipViewer";
import { LiveLoadChip } from "@/components/LiveLoadMarker";
import { PriorityBadge } from "./badges";
import CoreCoverLabelsModal from "./CoreCoverLabelsModal";
import CutListViewer from "./CutListViewer";
import DiversiTechLabelsModal from "./DiversiTechLabelsModal";
import JobAssigneeChips, { type AssignableUser } from "./JobAssigneeChips";
import JobPrintsSection from "./JobPrintsSection";
import JobShiftChips from "./JobShiftChips";
import StatusChipMenu from "./StatusChipMenu";
import { printCutList } from "@/lib/board/printCutList";
import { splitDaysLabel } from "@/lib/board/splitDays";
import { BOARD_ACTIVE_STATUSES } from "@/lib/board/statusOptions";
import { isCoreCoversCustomer } from "@/lib/coreCoverLabels";
import type { CutListLineItem } from "@/lib/cutList";
import { isDiversiTechCustomer } from "@/lib/diversitechLabels";
import { PROCESSES, parseProcesses } from "@/lib/processes";
import { fmtShortDate } from "@/lib/week";

// What GET /v2/api/board/:id returns, as far as the panel (and its jbr-02/03 edits) needs it.
interface PanelJob {
  id: string;
  customer: string | null;
  po_number: string | null;
  invoice_number: string | null;
  status: string;
  priority: string | null;
  priority_level: number | null;
  ship_date: string | null;
  delivery_time: string | null;
  carrier: string | null;
  load_count: number | null;
  notes: string | null;
  cutting_instructions: string | null;
  packing_instructions: string | null;
  ship_to_company: string | null;
  ship_to_attention: string | null;
  ship_to_street: string | null;
  ship_to_street2: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  ship_to_zip: string | null;
  processes: unknown;
  trailer_group_id: string | null;
  offload_zones_enabled: boolean;
  has_packing_slip: boolean;
  bol_count: number;
  hb_chunk_breakdown: string | null;
  hb_chunk_plan: string | null;
  hb_on_hand: string | null;
}

interface PanelResponse {
  ok: boolean;
  error?: string;
  job?: PanelJob;
  line_items?: CutListLineItem[];
  shifts?: string[];
}

interface OrderPanelProps {
  jobId: string | null;
  onClose: () => void;
  /** Archived/shipped: no status, crew, shift or order edits. */
  readOnly: boolean;
  assignableUsers: AssignableUser[];
  canManage: boolean;
  canChangeStatus: boolean;
  onChanged: () => void;
  onViewBol: (jobId: string) => void;
  onEditOrder?: (jobId: string) => void;
  /** From the board row: null = not live; [] = every load live; [n…] = only those loads. */
  liveLoads: number[] | null;
  /** From the board row (the per-job GET doesn't return it): the split-days line. */
  loadDays?: { load_number: number; day: string }[];
  /** Bump after the order may have changed elsewhere (the edit modal closed) to reload the panel. */
  refreshKey?: number;
}

const LINE_PREVIEW = 6;

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";
// A document tile sits in the wrap row while collapsed and takes the full row once its viewer opens.
const docTile =
  "min-w-0 rounded-md border border-[var(--card-border)] px-3 has-[[aria-expanded=true]]:basis-full has-[[aria-expanded=true]]:pb-3";
const docBtn =
  "inline-flex items-center gap-1.5 min-h-[46px] px-3 rounded-md border border-[var(--card-border)] text-sm font-semibold text-[var(--link)] cursor-pointer hover:bg-[var(--ghost-bg)] " +
  focusRing;
const footerBtn =
  "flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] lg:min-h-[44px] px-4 rounded-md text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed " +
  focusRing;

export default function OrderPanel(props: OrderPanelProps) {
  if (!props.jobId) return null;
  return <PanelBody key={`${props.jobId}:${props.refreshKey ?? 0}`} {...props} jobId={props.jobId} />;
}

function PanelBody({
  jobId,
  onClose,
  readOnly: readOnlyProp,
  assignableUsers,
  canManage,
  canChangeStatus,
  onChanged,
  onViewBol,
  onEditOrder,
  liveLoads,
  loadDays,
  refreshKey = 0,
}: OrderPanelProps & { jobId: string }) {
  const [data, setData] = useState<PanelResponse | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showAllLines, setShowAllLines] = useState(false);
  // cutlist-01: opt-in; shared by the viewer and the footer's Print cut list.
  const [includeChunks, setIncludeChunks] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [coreLabelsOpen, setCoreLabelsOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    (async () => {
      try {
        const res = await fetch(`/v2/api/board/${jobId}`);
        const json: PanelResponse = await res.json();
        if (cancelled) return;
        // Reloaded after the edit modal closed and the order is gone: it was deleted there.
        if (res.status === 404 && refreshKey > 0) {
          onClose();
          return;
        }
        setData(json);
      } catch {
        if (!cancelled) setData({ ok: false, error: "Network error — couldn't reach the server." });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, attempt]);

  async function handlePrint() {
    setPrinting(true);
    setPrintError(null);
    try {
      await printCutList(jobId, { includeChunks });
    } catch (e: any) {
      console.error("Cut list print failed:", e);
      setPrintError(e?.message || "Couldn't print the cut list. Please try again.");
    } finally {
      setPrinting(false);
    }
  }

  const job = data?.ok ? data.job : undefined;
  const lineItems = data?.line_items ?? [];
  const readOnly = readOnlyProp || (!!job && !BOARD_ACTIVE_STATUSES.has(job.status));
  const liveChip = liveLoads && <LiveLoadChip loads={liveLoads.length ? liveLoads : undefined} />;

  return (
    <>
      <aside
        aria-label="Order details"
        className="fixed inset-0 z-[45] flex flex-col bg-surface text-text lg:static lg:z-auto lg:w-[440px] lg:shrink-0 lg:border-l lg:border-[var(--line)] lg:[box-shadow:var(--shadow-md)]"
      >
        {/* Phone/tablet top bar */}
        <div className="lg:hidden shrink-0 flex items-center gap-1 px-2 min-h-[48px] border-b border-[var(--line)]">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Job Board"
            className={`inline-flex items-center justify-center w-11 h-11 rounded-lg text-text cursor-pointer ${focusRing}`}
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          <span className="text-sm font-semibold">Job Board</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain">
          <div className="flex items-start gap-2 px-5 pt-4 pb-2">
            <div className="flex-1 min-w-0">{job ? <PanelHeading job={job} /> : !data && <HeadingSkeleton />}</div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close order panel"
              className={`hidden lg:inline-flex shrink-0 items-center justify-center w-11 h-11 -mr-2 -mt-2 rounded-lg text-muted hover:text-text cursor-pointer ${focusRing}`}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          {!data && <BodySkeleton />}

          {data && !job && (
            <div role="alert" className="mx-5 flex items-center justify-between gap-3 text-sm text-[var(--warn-text)]">
              <span>{data.error || "Couldn't load this order."}</span>
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                className={`min-h-[44px] px-2 font-semibold underline cursor-pointer ${focusRing}`}
              >
                Retry
              </button>
            </div>
          )}

          {job && (
            <>
              <div className="flex flex-wrap items-center gap-x-3 px-5 pb-3">
                <StatusChipMenu
                  jobId={job.id}
                  status={job.status}
                  canChangeStatus={canChangeStatus}
                  readOnly={readOnly}
                  onSaved={(status) => {
                    setData((prev) => (prev?.job ? { ...prev, job: { ...prev.job, status } } : prev));
                    onChanged();
                  }}
                />
                <PriorityBadge priority={job.priority} priorityLevel={job.priority_level} />
                {liveChip}
              </div>

              <Section title="Schedule & crew">
                <ScheduleFields job={job} split={splitDaysLabel({ load_days: loadDays })} />
                <JobAssigneeChips
                  jobId={job.id}
                  assignableUsers={assignableUsers}
                  canManage={canManage && !readOnly}
                  showManagerHint={!readOnly}
                  onChanged={onChanged}
                />
                <JobShiftChips jobId={job.id} canManage={canManage && !readOnly} showManagerHint={!readOnly} />
              </Section>

              <Section title={`Line items · ${lineItems.length}`}>
                {lineItems.length === 0 && <p className="text-sm text-muted">No line items.</p>}
                <ul className="divide-y divide-[var(--line)] text-sm">
                  {(showAllLines ? lineItems : lineItems.slice(0, LINE_PREVIEW)).map((li, i) => (
                    <li key={i} className="flex items-start justify-between gap-4 py-2">
                      <span className="min-w-0 break-words">
                        {[li.dimensions || li.description, li.density].filter(Boolean).join(" · ") || "—"}
                        {li.part_number && <span className="block text-xs text-muted">Part # {li.part_number}</span>}
                      </span>
                      <span className="shrink-0 font-mono font-semibold tabular-nums">{li.quantity ?? 0}</span>
                    </li>
                  ))}
                </ul>
                {!showAllLines && lineItems.length > LINE_PREVIEW && (
                  <button
                    type="button"
                    onClick={() => setShowAllLines(true)}
                    className={`min-h-[44px] text-sm font-semibold text-[var(--link)] cursor-pointer ${focusRing}`}
                  >
                    Show all {lineItems.length}
                  </button>
                )}
              </Section>

              <Section title="Shipping">
                <ShippingBlock job={job} />
                {liveChip}
              </Section>

              {(job.cutting_instructions || job.packing_instructions) && (
                <Section title="Instructions">
                  <Instruction label="Cutting" text={job.cutting_instructions} />
                  <Instruction label="Packing" text={job.packing_instructions} />
                </Section>
              )}

              <Section title="Documents">
                <div className="flex flex-wrap items-start gap-2">
                  <div className={docTile}>
                    <PackingSlipViewer
                      src={job.has_packing_slip ? `/api/jobs/${job.id}/packing-slip` : null}
                      filename={`packing-slip-${job.id}.pdf`}
                    />
                  </div>
                  <div className={docTile}>
                    <CutListViewer
                      job={{ ...job, line_items: lineItems }}
                      includeChunks={includeChunks}
                      onIncludeChunksChange={setIncludeChunks}
                    />
                  </div>
                  {job.bol_count > 0 && (
                    <button type="button" onClick={() => onViewBol(job.id)} className={docBtn}>
                      <FileText size={16} className="shrink-0" aria-hidden="true" />
                      BOLs ({job.bol_count})
                    </button>
                  )}
                  <div className={docTile}>
                    <JobPrintsSection jobId={job.id} canEdit={false} mode="view" />
                  </div>
                  {isDiversiTechCustomer(job.customer) && (
                    <button type="button" onClick={() => setLabelsOpen(true)} className={docBtn}>
                      <Tag size={16} className="shrink-0" aria-hidden="true" />
                      DiversiTech labels
                    </button>
                  )}
                  {isCoreCoversCustomer(job.customer) && (
                    <button type="button" onClick={() => setCoreLabelsOpen(true)} className={docBtn}>
                      <Tag size={16} className="shrink-0" aria-hidden="true" />
                      Core Covers labels
                    </button>
                  )}
                </div>
              </Section>
            </>
          )}
        </div>

        {job && (
          <div className="shrink-0 border-t border-[var(--line)] bg-surface px-5 py-3 space-y-2">
            {printError && (
              <p role="alert" className="text-sm text-[var(--warn-text)]">
                {printError}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handlePrint}
                disabled={printing}
                className={`${footerBtn} bg-[var(--primary-bg)] text-[var(--primary-text)] hover:opacity-90`}
              >
                <Printer size={16} aria-hidden="true" />
                {printing ? "Preparing…" : "Print cut list"}
              </button>
              {onEditOrder && !readOnly && (
                <button
                  type="button"
                  onClick={() => onEditOrder(jobId)}
                  className={`${footerBtn} border border-[var(--input-border)] text-text hover:bg-[var(--ghost-bg)]`}
                >
                  Edit order
                </button>
              )}
            </div>
          </div>
        )}
      </aside>

      {/* Siblings of the panel, not children: inside it they'd be trapped under its z-[45] on phones. */}
      {job && (
        <DiversiTechLabelsModal
          isOpen={labelsOpen}
          onClose={() => setLabelsOpen(false)}
          job={job}
          lineItems={lineItems}
          fileKey={job.invoice_number || job.id}
        />
      )}
      {job && (
        <CoreCoverLabelsModal
          isOpen={coreLabelsOpen}
          onClose={() => setCoreLabelsOpen(false)}
          shipDate={job.ship_date}
          lineItems={lineItems}
          fileKey={job.invoice_number || job.id}
        />
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-[var(--line)] p-5 space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-text break-words">{children}</dd>
    </>
  );
}

function PanelHeading({ job }: { job: PanelJob }) {
  const meta = [
    job.invoice_number && `INV ${job.invoice_number}`,
    job.po_number && `PO ${job.po_number}`,
    job.ship_date && fmtShortDate(job.ship_date),
  ].filter(Boolean);
  return (
    <>
      {meta.length > 0 && <p className="text-xs font-mono tabular-nums text-muted break-words">{meta.join(" · ")}</p>}
      <h2 className="text-lg font-bold leading-snug break-words">{job.customer || "Untitled order"}</h2>
    </>
  );
}

function ScheduleFields({ job, split }: { job: PanelJob; split: string | null }) {
  const picked = parseProcesses(job.processes);
  const lines = PROCESSES.filter((p) => picked.some((x) => x.name === p.name)).map((p) => p.name);
  return (
    <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
      <Field label="Ship date">
        <span className="tabular-nums">{fmtShortDate(job.ship_date)}</span>
        {split && <span className="block text-xs text-muted">{split}</span>}
      </Field>
      <Field label="Lines">{lines.join(", ") || "No lines assigned"}</Field>
      <Field label="Notes">
        <span className="whitespace-pre-wrap">{job.notes || "—"}</span>
      </Field>
    </dl>
  );
}

function ShippingBlock({ job }: { job: PanelJob }) {
  const cityLine = [[job.ship_to_city, job.ship_to_state].filter(Boolean).join(", "), job.ship_to_zip].filter(Boolean).join(" ");
  const hasAddress = job.ship_to_company || job.ship_to_attention || job.ship_to_street || job.ship_to_street2 || cityLine;
  const loads = Number(job.load_count) || 0;
  const freight = [job.carrier, loads > 0 && `${loads} ${loads === 1 ? "load" : "loads"}`, job.delivery_time].filter(Boolean);
  return (
    <div className="space-y-2 text-sm leading-snug break-words">
      {hasAddress ? (
        <div>
          {job.ship_to_company && <div className="font-medium">{job.ship_to_company}</div>}
          {job.ship_to_attention && <div className="text-muted">{job.ship_to_attention}</div>}
          {job.ship_to_street && <div>{job.ship_to_street}</div>}
          {job.ship_to_street2 && <div>{job.ship_to_street2}</div>}
          {cityLine && <div>{cityLine}</div>}
        </div>
      ) : (
        <p className="text-muted">No ship-to address.</p>
      )}
      {freight.length > 0 && <p className="text-muted">{freight.join(" · ")}</p>}
    </div>
  );
}

function Instruction({ label, text }: { label: string; text: string | null }) {
  if (!text) return null;
  return (
    <div className="text-sm">
      <div className="text-xs font-semibold text-muted">{label}</div>
      <p className="whitespace-pre-wrap break-words">{text}</p>
    </div>
  );
}

const bar = "rounded bg-[var(--ghost-bg)] animate-pulse motion-reduce:animate-none";

function HeadingSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      <div className={`${bar} h-3 w-48`} />
      <div className={`${bar} h-5 w-64 max-w-full`} />
    </div>
  );
}

function BodySkeleton() {
  return (
    <div role="status">
      <span className="sr-only">Loading order…</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="border-t border-[var(--line)] p-5 space-y-3" aria-hidden="true">
          <div className={`${bar} h-3 w-28`} />
          <div className={`${bar} h-4 w-full`} />
          <div className={`${bar} h-4 w-2/3`} />
        </div>
      ))}
    </div>
  );
}
