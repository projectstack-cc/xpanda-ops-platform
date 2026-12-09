"use client";
// src/components/board/OrderPanel.tsx
// jbr-01 — the Job Board's order panel: replaces the row drop-down and the View modal on /v2/board.
// lg and up it docks as a 440px column beside the list (no scrim — the list stays usable); below lg it
// covers the screen at z-[45], under Modal's z-50, so the BOL viewer, edit and label modals stack above.
// Closes only from its own ✕ / Back button (modal-01). Reads GET /v2/api/board/:id once per mount and
// is keyed on jobId, so switching orders resets every viewer, modal and fetch.
// jbr-02 — in-place section edits (one section at a time, only the changed keys are sent):
//   Schedule & crew → PUT /v2/api/board/:id (ship date, notes) then PUT /v2/api/orders/:id (lines);
//   Shipping, Instructions → PUT /v2/api/orders/:id. Priority saves from its chip.
// jbr-03 — Line items edit through the shared LineItemsEditor: PUT /v2/api/orders/:id { line_items }
//   (+ total_bdft when changed). Every existing line keeps its id, part_id and zone fields, so the
//   route's id-preserving diff keeps cutting progress; the panel re-reads after saving (new rows get ids).
//   The self-saving tools OrderEditModal mounts (trailer group, zones, floor stock, chunk plan) sit in
//   "More". Every flag comes from lib/board/permissions.ts and is off on view-only orders. While a
//   section is dirty, leaving (✕ / Back, another row, a calendar order, Full edit in Orders) asks first.
// jbr-05 — the footer's "Full edit in Orders →" replaces the board's Edit order modal: it goes to
//   /v2/orders?edit=<id>&from=board, and the desk returns to /v2/board?job=<id> when its edit closes.
// OrderDetailModal stays for the schedule desk and the Orders desk.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, FileText, Printer, Tag, X } from "lucide-react";
import PackingSlipViewer from "@/components/PackingSlipViewer";
import { LiveLoadChip } from "@/components/LiveLoadMarker";
import CarrierSelect from "@/components/orders/CarrierSelect";
import LineItemsEditor from "@/components/orders/LineItemsEditor";
import type { OrderLineItem } from "@/components/orders/OrderEntryForm";
import CoreCoverLabelsModal from "./CoreCoverLabelsModal";
import CutListViewer from "./CutListViewer";
import DiversiTechLabelsModal from "./DiversiTechLabelsModal";
import HbChunkPlanSection from "./HbChunkPlanSection";
import HbFloorStockSection from "./HbFloorStockSection";
import JobAssigneeChips, { type AssignableUser } from "./JobAssigneeChips";
import JobPrintsSection from "./JobPrintsSection";
import JobShiftChips from "./JobShiftChips";
import OffloadZonesSection from "./OffloadZonesSection";
import OrderLinksSection from "./OrderLinksSection";
import PriorityChipMenu from "./PriorityChipMenu";
import ProcessPicker from "./ProcessPicker";
import StatusChipMenu from "./StatusChipMenu";
import type { BoardJob } from "./ProductionBoard";
import { boardPermissions, type PermissionMap } from "@/lib/board/permissions";
import { printCutList } from "@/lib/board/printCutList";
import { splitDaysLabel } from "@/lib/board/splitDays";
import { BOARD_ACTIVE_STATUSES } from "@/lib/board/statusOptions";
import { isCoreCoversCustomer } from "@/lib/coreCoverLabels";
import type { CutListLineItem } from "@/lib/cutList";
import { isDiversiTechCustomer } from "@/lib/diversitechLabels";
import { LINE_REQUIRED_MESSAGE, PROCESSES, hasProductionLine, mergeProcesses, parseProcesses } from "@/lib/processes";
import { linesMissingDims, missingDimsMessage } from "@/lib/orderLineDims";
import { fmtShortDate } from "@/lib/week";

// What GET /v2/api/board/:id returns, as far as the panel (and its jbr-03 edits) needs it.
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
  contact_name: string | null;
  contact_phone: string | null;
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
  total_bdft: number | null;
}

type PanelLineItem = CutListLineItem & {
  id?: string;
  part_id?: string | null;
  offload_seq?: number | null;
  zone_label?: string | null;
  zone_bdft?: number | null;
};

interface PanelResponse {
  ok: boolean;
  error?: string;
  job?: PanelJob;
  line_items?: PanelLineItem[];
  shifts?: string[];
}

interface OrderPanelProps {
  jobId: string | null;
  onClose: () => void;
  /** Archived/shipped: no status, crew, shift, section or order edits. */
  readOnly: boolean;
  isAdmin: boolean;
  permissions: PermissionMap;
  assignableUsers: AssignableUser[];
  /** The board's active jobs — trailer-group candidates (OrderLinksSection). */
  boardJobs: BoardJob[];
  onChanged: () => void;
  onViewBol: (jobId: string) => void;
  /** From the board row: null = not live; [] = every load live; [n…] = only those loads. */
  liveLoads: number[] | null;
  /** From the board row (the per-job GET doesn't return it): the split-days line. */
  loadDays?: { load_number: number; day: string }[];
  /** Bump after the order may have changed elsewhere (a board row's status chip) to reload the panel. */
  refreshKey?: number;
  /** Reports whether a section form has unsaved changes (the board guards row/calendar/close with it). */
  onDirtyChange?: (dirty: boolean) => void;
  /** The board asked to leave while dirty: show "Discard unsaved changes?". */
  leavePending?: boolean;
  onLeaveConfirm?: () => void;
  onLeaveCancel?: () => void;
}

type SectionKey = "schedule" | "lines" | "shipping" | "instructions";
const SECTION_LABEL: Record<SectionKey, string> = {
  schedule: "Schedule & crew",
  lines: "Line items",
  shipping: "Shipping",
  instructions: "Instructions",
};
const SECTION_KEYS: Record<SectionKey, string[]> = {
  schedule: ["ship_date", "notes"],
  lines: ["total_bdft"],
  shipping: [
    "ship_to_company",
    "ship_to_attention",
    "ship_to_street",
    "ship_to_street2",
    "ship_to_city",
    "ship_to_state",
    "ship_to_zip",
    "contact_name",
    "contact_phone",
    "carrier",
    "load_count",
    "delivery_time",
  ],
  instructions: ["cutting_instructions", "packing_instructions"],
};
const FIELD_LABEL: Record<string, string> = {
  ship_date: "Ship date",
  notes: "Notes",
  ship_to_company: "Company",
  ship_to_attention: "Attention",
  ship_to_street: "Street",
  ship_to_street2: "Street 2",
  ship_to_city: "City",
  ship_to_state: "State",
  ship_to_zip: "ZIP",
  contact_name: "Contact name",
  contact_phone: "Contact phone",
  carrier: "Carrier",
  load_count: "Loads",
  delivery_time: "Delivery time",
  cutting_instructions: "Cutting instructions",
  packing_instructions: "Packing instructions",
  total_bdft: "Total bdft",
};

interface Draft {
  values: Record<string, string>;
  lines: string[];
  /** Lines section: a deep copy of the order's line items (id, part_id and zone fields included). */
  items: OrderLineItem[];
}

function toEditLines(items: PanelLineItem[]): OrderLineItem[] {
  return items.map((li) => ({
    id: li.id ?? undefined,
    part_id: li.part_id ?? undefined,
    part_number: li.part_number ?? "",
    description: li.description ?? "",
    quantity: li.quantity == null ? "" : String(li.quantity),
    dimensions: li.dimensions ?? "",
    density: li.density ?? "",
    offload_seq: li.offload_seq ?? null,
    zone_label: li.zone_label ?? null,
    zone_bdft: li.zone_bdft ?? null,
  }));
}

// Dirty check for the Lines section: trimmed strings, quantity as a number.
function normLines(items: OrderLineItem[]): string {
  const t = (v: unknown) => String(v ?? "").trim();
  return JSON.stringify(
    items.map((li) => [
      li.id ?? null,
      li.part_id ?? null,
      t(li.part_number),
      t(li.description),
      Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : t(li.quantity),
      t(li.dimensions),
      t(li.density),
      li.offload_seq ?? null,
      li.zone_label ?? null,
      li.zone_bdft ?? null,
    ]),
  );
}

function lineNames(job: PanelJob): string[] {
  const picked = parseProcesses(job.processes);
  return PROCESSES.filter((p) => picked.some((x) => x.name === p.name)).map((p) => p.name);
}

function draftFor(section: SectionKey, job: PanelJob, items: PanelLineItem[]): Draft {
  const values: Record<string, string> = {};
  for (const k of SECTION_KEYS[section]) {
    const v = (job as unknown as Record<string, unknown>)[k];
    values[k] =
      k === "load_count" ? String(Number(v) || 1) : k === "total_bdft" ? String(Number(v) || 0) : v == null ? "" : String(v);
  }
  return { values, lines: lineNames(job), items: section === "lines" ? toEditLines(items) : [] };
}

const LINE_PREVIEW = 6;
const fieldId = (key: string) => `jbr-f-${key}`;

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";
// Form classes copied from OrderEditModal (not imported across); 48px on phones.
const inputClass =
  "w-full min-h-[48px] lg:min-h-[44px] rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] text-text text-sm px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";
const labelClass = "block text-xs font-semibold text-muted mb-1";
// A document tile sits in the wrap row while collapsed and takes the full row once its viewer opens.
const docTile =
  "min-w-0 rounded-md border border-[var(--card-border)] px-3 has-[[aria-expanded=true]]:basis-full has-[[aria-expanded=true]]:pb-3";
const docBtn =
  "inline-flex items-center gap-1.5 min-h-[46px] px-3 rounded-md border border-[var(--card-border)] text-sm font-semibold text-[var(--link)] cursor-pointer hover:bg-[var(--ghost-bg)] " +
  focusRing;
const footerBtn =
  "flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] lg:min-h-[44px] px-4 rounded-md text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed " +
  focusRing;
const formBtn =
  "inline-flex items-center justify-center min-h-[48px] lg:min-h-[44px] px-4 rounded-md text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed " +
  focusRing;
const primaryBtn = `${formBtn} bg-[var(--primary-bg)] text-[var(--primary-text)] hover:opacity-90`;
const ghostBtn = `${formBtn} border border-[var(--input-border)] text-text hover:bg-[var(--ghost-bg)]`;
const linkBtn = `inline-flex items-center min-h-[44px] px-2 text-sm font-semibold text-[var(--link)] cursor-pointer hover:underline ${focusRing}`;

export default function OrderPanel(props: OrderPanelProps) {
  if (!props.jobId) return null;
  return <PanelBody key={`${props.jobId}:${props.refreshKey ?? 0}`} {...props} jobId={props.jobId} />;
}

function PanelBody({
  jobId,
  onClose,
  readOnly: readOnlyProp,
  isAdmin,
  permissions,
  assignableUsers,
  boardJobs,
  onChanged,
  onViewBol,
  liveLoads,
  loadDays,
  refreshKey = 0,
  onDirtyChange,
  leavePending = false,
  onLeaveConfirm,
  onLeaveCancel,
}: OrderPanelProps & { jobId: string }) {
  const router = useRouter();
  const [data, setData] = useState<PanelResponse | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showAllLines, setShowAllLines] = useState(false);
  // cutlist-01: opt-in; shared by the viewer and the footer's Print cut list.
  const [includeChunks, setIncludeChunks] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [coreLabelsOpen, setCoreLabelsOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  // jbr-02: section editing.
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [blockedBy, setBlockedBy] = useState<SectionKey | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lineError, setLineError] = useState(false);
  // jbr-03: once a Lines save is blocked for blank dims, mark the rows still missing them.
  const [dimsChecked, setDimsChecked] = useState(false);
  const [leaveNext, setLeaveNext] = useState<(() => void) | null>(null);
  const [moreOpen, setMoreOpen] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches,
  );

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

  // Re-read without the skeleton. Non-fatal: on failure the panel keeps what it showed.
  async function refetch(): Promise<PanelResponse | null> {
    try {
      const res = await fetch(`/v2/api/board/${jobId}`);
      const json: PanelResponse = await res.json();
      if (res.ok && json.ok) {
        setData(json);
        return json;
      }
    } catch {
      // fall through
    }
    return null;
  }

  // After a self-saving tool in "More" wrote: re-read, then refresh the board.
  async function reloadAfterTool() {
    await refetch();
    onChanged();
  }

  const job = data?.ok ? data.job : undefined;
  const lineItems = data?.line_items ?? [];
  const readOnly = readOnlyProp || (!!job && !BOARD_ACTIVE_STATUSES.has(job.status));
  const perms = boardPermissions(isAdmin, permissions);
  const canManageCrew = perms.canManageCrew && !readOnly;
  const canChangeStatus = perms.canChangeStatus && !readOnly;
  const canEditSchedule = perms.canEditSchedule && !readOnly;
  const canEditOrder = perms.canEditOrder && !readOnly;
  const canEditPrints = perms.canEditPrints && !readOnly;
  const canEditJob = perms.canEditJob && !readOnly;
  const canDeleteOrder = perms.canDeleteOrder && !readOnly;
  const liveChip = liveLoads && <LiveLoadChip loads={liveLoads.length ? liveLoads : undefined} />;

  const original = editing && job ? draftFor(editing, job, lineItems) : null;
  const changedKeys = draft && original && editing ? SECTION_KEYS[editing].filter((k) => draft.values[k] !== original.values[k]) : [];
  const linesChanged =
    editing === "schedule" && canEditOrder && !!draft && !!original && draft.lines.join("|") !== original.lines.join("|");
  const itemsChanged = editing === "lines" && !!draft && !!original && normLines(draft.items) !== normLines(original.items);
  const dirty = changedKeys.length > 0 || linesChanged || itemsChanged;
  const missingDimRows = new Set(dimsChecked && editing === "lines" && draft ? linesMissingDims(draft.items) : []);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(
    () => () => onDirtyChange?.(false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function openSection(section: SectionKey, from: PanelJob, items: PanelLineItem[] = lineItems) {
    setEditing(section);
    setDraft(draftFor(section, from, items));
    setBlockedBy(null);
    setSaveError(null);
    setLineError(false);
    setDimsChecked(false);
  }

  function startEdit(section: SectionKey) {
    if (!job) return;
    if (editing && editing !== section && dirty) {
      setBlockedBy(section);
      return;
    }
    openSection(section, job);
  }

  function cancelEdit() {
    setEditing(null);
    setDraft(null);
    setBlockedBy(null);
    setSaveError(null);
    setLineError(false);
    setDimsChecked(false);
  }

  function showDims(msg: string) {
    setSaveError(msg);
    setDimsChecked(true);
    const first = draft ? linesMissingDims(draft.items)[0] : undefined;
    if (first) requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-line-dims="${first}"]`)?.focus());
  }

  // Lines section save: client dims check, then the orders PUT mapped exactly like OrderEditModal's
  // save; then re-read (new rows get server ids).
  async function saveLines(): Promise<PanelJob | null> {
    if (!job || !draft) return null;
    const dimsMsg = missingDimsMessage(draft.items);
    if (dimsMsg) {
      showDims(dimsMsg);
      return null;
    }
    const payload: Record<string, unknown> = {
      line_items: draft.items.map((li) => ({
        id: li.id || undefined,
        part_id: li.part_id || undefined,
        part_number: (li.part_number || "").trim(),
        description: (li.description || "").trim(),
        quantity: Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : 0,
        dimensions: (li.dimensions || "").trim(),
        density: li.density || "",
        offload_seq: li.offload_seq ?? null,
        zone_label: li.zone_label ?? null,
        zone_bdft: li.zone_bdft ?? null,
      })),
    };
    if (changedKeys.includes("total_bdft")) {
      const n = Number(draft.values.total_bdft.trim());
      if (!Number.isFinite(n) || n < 0) {
        setSaveError("Total bdft must be a number, 0 or more.");
        focusFirst(["total_bdft"], "total_bdft");
        return null;
      }
      payload.total_bdft = n;
    }
    setSaving(true);
    try {
      const res = await fetch(`/v2/api/orders/${job.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        if (json?.code === "line_missing_dims") showDims(json.error);
        else setSaveError(json?.error || `Couldn't save (HTTP ${res.status}).`);
        return null;
      }
    } catch {
      setSaveError("Network error — couldn't reach the server.");
      return null;
    } finally {
      setSaving(false);
    }
    const fresh = await refetch();
    cancelEdit();
    onChanged();
    return fresh?.job ?? job;
  }

  function setValue(key: string, value: string) {
    setDraft((d) => (d ? { ...d, values: { ...d.values, [key]: value } } : d));
  }

  function focusFirst(keys: string[], error: string) {
    const lower = error.toLowerCase();
    const named =
      keys.find((k) => lower.includes(k) || lower.includes(k.replace(/_/g, " ")) || lower.includes(FIELD_LABEL[k]?.toLowerCase() ?? "\u0000")) ??
      keys[0];
    if (named) requestAnimationFrame(() => document.getElementById(fieldId(named))?.focus());
  }

  function focusLines() {
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`#${fieldId("processes")} input`)?.focus());
  }

  async function put(url: string, payload: Record<string, unknown>) {
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) return { ok: false as const, error: json?.error || `Couldn't save (HTTP ${res.status}).`, code: json?.code as string | undefined };
      return { ok: true as const };
    } catch {
      return { ok: false as const, error: "Network error — couldn't reach the server.", code: undefined };
    }
  }

  // Saves the open section. Returns the patched job on success (null on failure / nothing to do).
  async function saveSection(): Promise<PanelJob | null> {
    if (!job || !editing || !draft) return null;
    if (!dirty) {
      cancelEdit();
      return job;
    }
    if (editing === "lines") return saveLines();
    setSaveError(null);
    setLineError(false);

    const values: Record<string, string> = {};
    for (const k of changedKeys) values[k] = draft.values[k].trim();
    if ("load_count" in values) {
      const n = Number(values.load_count);
      if (!Number.isInteger(n) || n < 1) {
        setSaveError("Loads must be a whole number, 1 or more.");
        focusFirst(["load_count"], "load_count");
        return null;
      }
    }
    if (linesChanged && job.status !== "shipped" && !hasProductionLine(draft.lines)) {
      setLineError(true);
      focusLines();
      return null;
    }

    setSaving(true);
    let patched: PanelJob = job;
    try {
      if (editing === "schedule") {
        if (changedKeys.length) {
          const r = await put(`/v2/api/board/${job.id}`, values);
          if (!r.ok) {
            setSaveError(r.error);
            focusFirst(changedKeys, r.error);
            return null;
          }
          patched = { ...patched, ...values };
        }
        if (linesChanged) {
          const r = await put(`/v2/api/orders/${job.id}`, { processes: draft.lines });
          if (!r.ok) {
            // The board part (if any) stays saved; the form keeps only the line change dirty.
            setData((prev) => (prev?.job ? { ...prev, job: patched } : prev));
            if (changedKeys.length) onChanged();
            if (r.code === "line_required") {
              setLineError(true);
            } else {
              setSaveError(changedKeys.length ? `Ship date and notes saved, but lines didn't: ${r.error}` : r.error);
            }
            focusLines();
            return null;
          }
          patched = { ...patched, processes: mergeProcesses(draft.lines, parseProcesses(job.processes)) };
        }
      } else {
        const payload: Record<string, unknown> = { ...values };
        if ("load_count" in values) payload.load_count = Number(values.load_count);
        const r = await put(`/v2/api/orders/${job.id}`, payload);
        if (!r.ok) {
          setSaveError(r.error);
          focusFirst(changedKeys, r.error);
          return null;
        }
        patched = { ...patched, ...(payload as Partial<PanelJob>) };
      }
    } finally {
      setSaving(false);
    }

    setData((prev) => (prev?.job ? { ...prev, job: patched } : prev));
    cancelEdit();
    onChanged();
    return patched;
  }

  // The "Unsaved changes in X" bar inside the open section (another section's Edit was clicked).
  async function saveThenSwitch() {
    const target = blockedBy;
    const next = await saveSection();
    if (next && target) openSection(target, next);
  }

  // Leaving the panel while dirty (internal: Edit order; external: the board's row/calendar/close).
  function requestLeave(next: () => void) {
    if (dirty) setLeaveNext(() => next);
    else next();
  }
  function discardAndLeave() {
    cancelEdit();
    const next = leaveNext;
    setLeaveNext(null);
    if (next) next();
    else onLeaveConfirm?.();
  }
  function keepEditing() {
    setLeaveNext(null);
    onLeaveCancel?.();
  }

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

  const editAction = (section: SectionKey, allowed: boolean) =>
    allowed && editing !== section ? (
      <button type="button" onClick={() => startEdit(section)} aria-label={`Edit ${SECTION_LABEL[section]}`} className={`${linkBtn} -mr-2`}>
        Edit
      </button>
    ) : null;

  const formFooter = (
    <div className="space-y-2 pt-1">
      {blockedBy && editing && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2 text-sm text-[var(--warn-text)]">
          <span className="flex-1 min-w-[12rem]">
            Unsaved changes in <em className="font-semibold not-italic">{SECTION_LABEL[editing]}</em>
          </span>
          <button type="button" onClick={() => void saveThenSwitch()} disabled={saving} className={`${linkBtn} text-[var(--warn-text)] underline`}>
            Save
          </button>
          <button
            type="button"
            onClick={() => job && openSection(blockedBy, job)}
            disabled={saving}
            className={`${linkBtn} text-[var(--warn-text)] underline`}
          >
            Discard
          </button>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => void saveSection()} disabled={saving} className={`${primaryBtn} flex-1 sm:flex-none`}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={cancelEdit} disabled={saving} className={`${ghostBtn} flex-1 sm:flex-none`}>
          Cancel
        </button>
      </div>
      {saveError && (
        <p role="alert" className="text-sm text-[var(--warn-text)]">
          {saveError}
        </p>
      )}
    </div>
  );

  const textField = (key: string, opts: { type?: string; min?: number; inputMode?: "numeric" | "tel" } = {}) =>
    draft && (
      <FormField id={fieldId(key)} label={FIELD_LABEL[key]}>
        <input
          id={fieldId(key)}
          type={opts.type ?? "text"}
          min={opts.min}
          inputMode={opts.inputMode}
          value={draft.values[key] ?? ""}
          onChange={(e) => setValue(key, e.target.value)}
          className={inputClass}
        />
      </FormField>
    );
  const areaField = (key: string, placeholder?: string) =>
    draft && (
      <FormField id={fieldId(key)} label={FIELD_LABEL[key]}>
        <AutoTextarea id={fieldId(key)} value={draft.values[key] ?? ""} onChange={(v) => setValue(key, v)} placeholder={placeholder} />
      </FormField>
    );

  const split = splitDaysLabel({ load_days: loadDays });
  const loadCount = Number(job?.load_count) || 1;
  const perLoadHint = loadCount > 1 && (
    <p className="text-xs text-muted">Per-load times &amp; carriers: edit in Full edit or on the Logistics dashboard.</p>
  );
  const hasInstructions = !!(job?.cutting_instructions || job?.packing_instructions);
  const zoneItems: OrderLineItem[] = toEditLines(lineItems);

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

        {(leavePending || leaveNext) && (
          <div
            role="alert"
            className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--warn-border)] bg-[var(--warn-bg)] px-5 py-2 text-sm font-semibold text-[var(--warn-text)]"
          >
            <span className="flex-1 min-w-[10rem]">Discard unsaved changes?</span>
            <button type="button" onClick={discardAndLeave} className={`${linkBtn} text-[var(--warn-text)] underline`}>
              Discard
            </button>
            <button type="button" onClick={keepEditing} className={`${linkBtn} text-[var(--warn-text)] underline`}>
              Keep editing
            </button>
          </div>
        )}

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
                <PriorityChipMenu
                  jobId={job.id}
                  priority={job.priority}
                  priorityLevel={job.priority_level}
                  canEdit={canEditSchedule}
                  onSaved={(next) => {
                    setData((prev) => (prev?.job ? { ...prev, job: { ...prev.job, ...next } } : prev));
                    onChanged();
                  }}
                />
                {liveChip}
              </div>

              <Section title={SECTION_LABEL.schedule} action={editAction("schedule", canEditSchedule)}>
                {editing === "schedule" && draft ? (
                  <div className="space-y-3">
                    <div>
                      {textField("ship_date", { type: "date" })}
                      {split && (
                        <p className="mt-1 text-xs text-muted">
                          {split}
                          <span className="block">Per-load ship days come from the schedule sheet.</span>
                        </p>
                      )}
                    </div>
                    {areaField("notes")}
                    <div id={fieldId("processes")} className="space-y-2">
                      <span className={labelClass}>Lines</span>
                      {canEditOrder ? (
                        <>
                          {lineError && (
                            <p role="alert" className="text-xs font-semibold text-[var(--warn-text)]">
                              {LINE_REQUIRED_MESSAGE}
                            </p>
                          )}
                          <ProcessPicker
                            value={draft.lines}
                            onChange={(names) => setDraft((d) => (d ? { ...d, lines: names } : d))}
                          />
                        </>
                      ) : (
                        <p className="text-sm">
                          {lineNames(job).join(", ") || "No lines assigned"}
                          <span className="block text-xs text-muted">Ask an Orders editor to change lines.</span>
                        </p>
                      )}
                    </div>
                    {formFooter}
                  </div>
                ) : (
                  <ScheduleFields job={job} split={split} />
                )}
                <JobAssigneeChips
                  jobId={job.id}
                  assignableUsers={assignableUsers}
                  canManage={canManageCrew}
                  showManagerHint={!readOnly}
                  onChanged={onChanged}
                />
                <JobShiftChips jobId={job.id} canManage={canManageCrew} showManagerHint={!readOnly} />
              </Section>

              <Section title={`Line items · ${lineItems.length}`} action={editAction("lines", canEditOrder)}>
                {editing === "lines" && draft ? (
                  <div className="space-y-3">
                    {job.offload_zones_enabled && (
                      <p className="rounded-md bg-[var(--info-bg)] px-3 py-2 text-xs text-[var(--info-text)]">
                        Zones are on. New lines start without a zone; set them under More → Offload zones after saving.
                      </p>
                    )}
                    <LineItemsEditor
                      compact
                      lines={draft.items}
                      onChange={(items) => setDraft((d) => (d ? { ...d, items } : d))}
                      missingDimRows={missingDimRows}
                      disabled={saving}
                    />
                    <div className="max-w-[12rem]">{textField("total_bdft", { type: "number", min: 0, inputMode: "numeric" })}</div>
                    {formFooter}
                  </div>
                ) : (
                <>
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
                {Number(job.total_bdft) > 0 && <p className="text-xs text-muted">Total {job.total_bdft} bdft</p>}
                </>
                )}
              </Section>

              <Section title={SECTION_LABEL.shipping} action={editAction("shipping", canEditOrder)}>
                {editing === "shipping" && draft ? (
                  <div className="space-y-3">
                    {textField("ship_to_company")}
                    {textField("ship_to_attention")}
                    {textField("ship_to_street")}
                    {textField("ship_to_street2")}
                    <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_80px_104px] gap-3">
                      {textField("ship_to_city")}
                      {textField("ship_to_state")}
                      {textField("ship_to_zip")}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {textField("contact_name")}
                      {textField("contact_phone", { type: "tel", inputMode: "tel" })}
                    </div>
                    <FormField id={fieldId("carrier")} label={FIELD_LABEL.carrier}>
                      <CarrierSelect
                        id={fieldId("carrier")}
                        value={draft.values.carrier ?? ""}
                        onChange={(v) => setValue("carrier", v)}
                        className={inputClass}
                      />
                    </FormField>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {textField("load_count", { type: "number", min: 1, inputMode: "numeric" })}
                      {textField("delivery_time")}
                    </div>
                    {perLoadHint}
                    <p className="text-xs text-muted">Changing any ship-to field clears the verified badge.</p>
                    {formFooter}
                  </div>
                ) : (
                  <>
                    <ShippingBlock job={job} />
                    {perLoadHint}
                    {liveChip}
                  </>
                )}
              </Section>

              {(hasInstructions || canEditOrder) && (
                <Section title={SECTION_LABEL.instructions} action={editAction("instructions", canEditOrder)}>
                  {editing === "instructions" && draft ? (
                    <div className="space-y-3">
                      {areaField("cutting_instructions", "Routing, taper notes, batch sizes…")}
                      {areaField("packing_instructions", "Labeling, load on risers, QC requirements, unloading notes…")}
                      {formFooter}
                    </div>
                  ) : hasInstructions ? (
                    <>
                      <Instruction label="Cutting" text={job.cutting_instructions} />
                      <Instruction label="Packing" text={job.packing_instructions} />
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                      <span>No instructions yet.</span>
                      <button type="button" onClick={() => startEdit("instructions")} className={`${linkBtn} -ml-2`}>
                        Add instructions
                      </button>
                    </div>
                  )}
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
                    <JobPrintsSection jobId={job.id} canEdit={canEditPrints} mode={canEditPrints ? "edit" : "view"} />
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

              <section className="border-t border-[var(--line)] p-5 space-y-3">
                <button
                  type="button"
                  onClick={() => setMoreOpen((v) => !v)}
                  aria-expanded={moreOpen}
                  aria-controls="jbr-more"
                  className={`flex w-full items-center gap-2 min-h-[44px] -my-2 text-left cursor-pointer ${focusRing}`}
                >
                  {moreOpen ? (
                    <ChevronDown size={16} className="shrink-0 text-muted" aria-hidden="true" />
                  ) : (
                    <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden="true" />
                  )}
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">More</span>
                  <span className="text-sm text-muted">Zones, trailer group &amp; stops, floor stock</span>
                </button>
                {moreOpen && (
                  <div id="jbr-more" className="space-y-5">
                    <OrderLinksSection
                      jobId={job.id}
                      shipDate={job.ship_date}
                      trailerGroupId={job.trailer_group_id}
                      boardJobs={boardJobs}
                      canEdit={canEditJob}
                      onChanged={() => void reloadAfterTool()}
                    />
                    <OffloadZonesSection
                      jobId={job.id}
                      enabled={job.offload_zones_enabled}
                      lineItems={zoneItems}
                      canEdit={canDeleteOrder}
                      disabled={dirty}
                      onChanged={() => void reloadAfterTool()}
                    />
                    <HbFloorStockSection
                      jobId={job.id}
                      hbChunkBreakdown={job.hb_chunk_breakdown}
                      hbOnHand={job.hb_on_hand}
                      canEdit={canEditJob}
                      onChanged={() => void reloadAfterTool()}
                    />
                    <HbChunkPlanSection
                      jobId={job.id}
                      hbChunkBreakdown={job.hb_chunk_breakdown}
                      hbChunkPlan={job.hb_chunk_plan ?? null}
                      canEdit={canEditJob}
                      onChanged={() => void reloadAfterTool()}
                    />
                  </div>
                )}
              </section>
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
              {canEditOrder && !readOnly && (
                <button
                  type="button"
                  onClick={() => requestLeave(() => router.push(`/orders?edit=${jobId}&from=board`))}
                  className={`${footerBtn} border border-[var(--input-border)] text-text hover:bg-[var(--ghost-bg)]`}
                >
                  Full edit in Orders
                  <ArrowRight size={16} aria-hidden="true" />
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

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-[var(--line)] p-5 space-y-3">
      <div className="flex min-h-[24px] items-center justify-between gap-2 -my-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function FormField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
    </div>
  );
}

// Grows with its content (3 rows minimum); manual resize still works.
function AutoTextarea({
  id,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      id={id}
      rows={3}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputClass} resize-y overflow-hidden`}
    />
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
  return (
    <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
      <Field label="Ship date">
        <span className="tabular-nums">{fmtShortDate(job.ship_date)}</span>
        {split && <span className="block text-xs text-muted">{split}</span>}
      </Field>
      <Field label="Lines">{lineNames(job).join(", ") || "No lines assigned"}</Field>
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
  const contact = [job.contact_name, job.contact_phone].filter(Boolean);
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
      {contact.length > 0 && <p className="text-muted">Contact: {contact.join(" · ")}</p>}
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
