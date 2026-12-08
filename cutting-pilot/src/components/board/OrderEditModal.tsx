"use client";
// src/components/board/OrderEditModal.tsx
// P439 — full in-place edit modal opened from the Edit button on each /v2/board row. Mirrors
// what the legacy jobs/index.html "Edit Job" modal edits (customer, PO, INV, ship-to, ship_date,
// status, priority, notes, cutting/packing instructions, line items), adds the assignment chip
// section (manager-only writes via the legacy /api/jobs/:id/assignments endpoints), and reuses
// the cut-list + packing-slip dropdown viewers from OrderDetailModal. Save posts to
// PUT /v2/api/orders/:id. jb-10: Job Shifts moved out of this modal; they live in the
// order panel (OrderPanel → JobShiftChips) since jbr-01 removed the row drop-down.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import Modal from "@/components/Modal";
import PdfViewer from "@/components/PdfViewer";
import CutListChunkToggle from "@/components/CutListChunkToggle";
import { buildCutListPdf, type CutListJob, type CutListLineItem } from "@/lib/cutList";
import PartsPicker from "@/components/orders/PartsPicker";
import CarrierSelect from "@/components/orders/CarrierSelect";
import type { OrderLineItem } from "@/components/orders/OrderEntryForm";
import ProcessPicker from "./ProcessPicker";
import PrioritySelect from "./PrioritySelect";
import { fromPriorityChoice, toPriorityChoice } from "@/lib/priority";
import { statusOptionsFor } from "@/lib/board/statusOptions";
import HbFloorStockSection from "./HbFloorStockSection";
import HbChunkPlanSection from "./HbChunkPlanSection";
import OrderLinksSection from "./OrderLinksSection";
import JobPrintsSection from "./JobPrintsSection";
import OffloadZonesSection from "./OffloadZonesSection";
import LoadTimesEditor, {
  carriersFromPayload,
  carriersKey,
  carriersToPut,
  draftsFromRows,
  draftsKey,
  draftsToPut,
  type LoadTimeDraft,
  type LoadTimesData,
} from "@/components/orders/LoadTimesEditor";
import type { BoardJob } from "./ProductionBoard";
import { LINE_REQUIRED_MESSAGE, hasProductionLine, mergeProcesses, parseProcesses, type JobProcess } from "@/lib/processes";
import { linesMissingDims, missingDimsMessage } from "@/lib/orderLineDims";
import { boardPermissions } from "@/lib/board/permissions";

interface EditJob {
  id: string;
  customer: string | null;
  po_number: string | null;
  invoice_number: string | null;
  status: string;
  priority: string | null;
  priority_level: number | null;
  ship_date: string | null;
  ship_day: string | null;
  location: string | null;
  delivery_time: string | null;
  method: string | null;
  carrier: string | null;
  load_count: number | null;
  total_bdft: number | null;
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
  source: string | null;
  processes: JobProcess[];
  has_packing_slip: boolean;
  hb_chunk_breakdown: string | null;
  hb_on_hand: string | null;
  hb_chunk_plan: string | null;
  offload_zones_enabled: boolean;
  trailer_group_id: string | null;
}

interface StoredLineItem {
  id?: string;
  part_id: string | null;
  part_number: string | null;
  description: string | null;
  quantity: number | string | null;
  dimensions: string | null;
  density: string | null;
  // slip-parse-03: offload-zone columns — round-tripped so a save doesn't wipe them.
  offload_seq?: number | null;
  zone_label?: string | null;
  zone_bdft?: number | null;
}

interface BoardResponse {
  ok: boolean;
  error?: string;
  job?: EditJob;
  line_items?: StoredLineItem[];
}

interface Assignee {
  user_id: string;
  name: string;
}
interface AssignableUser {
  id: string;
  name: string;
  username: string;
}

interface OrderEditModalProps {
  jobId: string | null;
  // jb-06: board payload — trailer-group link candidates are filtered from it (legacy rule).
  boardJobs?: BoardJob[];
  onClose: () => void;
  onSaved: () => void;
  // Read-only user context for manager gating of the Assignees chip section. The
  // server enforces these too, but mirroring them client-side avoids showing controls that
  // will 403 on click.
  isAdmin?: boolean;
  permissions?: Record<string, { view?: boolean; edit?: boolean }>;
}

const inputClass =
  "w-full min-h-[44px] rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] text-text text-sm px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";
const labelClass = "block text-xs font-semibold text-muted mb-1";

const EMPTY_LINE: OrderLineItem = { part_number: "", description: "", quantity: "", dimensions: "", density: "" };

// Module-level cache for /api/assignable-users (lazy, once per session — same trick
// ProductionBoard.tsx uses for the order panel; the row drop-down was removed in jbr-01).
let assignableUsersCache: AssignableUser[] | null = null;

// Maps the GET /v2/api/board/:id line items to the editor's local shape. Shared by the initial load
// and jb-07's handleZonesChanged so both build the dirty snapshot identically.
function toOrderLineItems(items: StoredLineItem[] | undefined): OrderLineItem[] {
  return (items ?? []).map((li) => ({
    id: li.id ?? undefined,
    part_id: li.part_id ?? undefined,
    part_number: li.part_number ?? "",
    description: li.description ?? "",
    quantity: li.quantity == null ? "" : String(li.quantity),
    dimensions: li.dimensions ?? "",
    density: li.density ?? "",
    offload_seq: li.offload_seq ?? null, zone_label: li.zone_label ?? null, zone_bdft: li.zone_bdft ?? null,
  }));
}

export default function OrderEditModal({ jobId, onClose, onSaved, boardJobs = [], isAdmin = false, permissions = {} }: OrderEditModalProps) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [job, setJob] = useState<EditJob | null>(null);
  const [lineItems, setLineItems] = useState<OrderLineItem[]>([{ ...EMPTY_LINE }]);
  // ord-dims-01: once a save is blocked for blank dims, highlight rows still missing them —
  // recomputed from lineItems, so typing dims or removing the row clears it.
  const [dimsChecked, setDimsChecked] = useState(false);
  const missingDimRows = new Set(dimsChecked ? linesMissingDims(lineItems) : []);
  const saveErrorRef = useRef<HTMLDivElement>(null);
  function showDimsError(msg: string) {
    setSaveError(msg);
    setDimsChecked(true);
    requestAnimationFrame(() => saveErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }
  // ord-line-01: once a save is blocked for no Main Line / Blue Line, flag the Cutting lines
  // section until one is ticked (derived from job.processes, so ticking ML or BL clears it).
  const [lineChecked, setLineChecked] = useState(false);
  const lineMissing = lineChecked && !!job && job.status !== "shipped" && !hasProductionLine(job.processes);
  function showLineError() {
    setSaveError(LINE_REQUIRED_MESSAGE);
    setLineChecked(true);
    requestAnimationFrame(() => saveErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([]);
  const [addingUserId, setAddingUserId] = useState("");
  const [assignError, setAssignError] = useState<string | null>(null);

  const [partsPickerOpen, setPartsPickerOpen] = useState(false);

  // Packing-slip + cut-list dropdown viewers (lifted from OrderDetailModal.tsx).
  const [slipOpen, setSlipOpen] = useState(false);
  const [cutListOpen, setCutListOpen] = useState(false);
  const [cutListLoading, setCutListLoading] = useState(false);
  const [cutListDoc, setCutListDoc] = useState<{ src: string; filename: string } | null>(null);
  const [cutListError, setCutListError] = useState<string | null>(null);
  const cutListBlobUrlRef = useRef<string | null>(null);
  // cutlist-01: opt-in chunk breakdown — unchecked at the start of every modal session.
  const [includeChunks, setIncludeChunks] = useState(false);

  const [originalSnapshot, setOriginalSnapshot] = useState<string>("");

  // jb-02: in-UI delete confirmation (no window.confirm) — reuses legacy DELETE /api/jobs.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // The SAVED load_count from the fetched job, not the edit field (per-load editors key on it).
  const [savedLoadCount, setSavedLoadCount] = useState(1);

  // dlv-03: per-load delivery times (GET/PUT /v2/api/orders/:id/load-times), saved after the order PUT.
  const [loadTimesData, setLoadTimesData] = useState<LoadTimesData | null>(null);
  const [loadTimes, setLoadTimes] = useState<LoadTimeDraft[]>([]);
  const [loadTimesSeed, setLoadTimesSeed] = useState("");
  const [loadTimesError, setLoadTimesError] = useState<string | null>(null);
  // mlc-02: per-load carriers (GET/PUT /v2/api/orders/:id/load-carriers), saved after the load-times PUT.
  // null = not loaded (the column stays hidden and nothing is saved).
  const [loadCarriers, setLoadCarriers] = useState<Record<number, string> | null>(null);
  const [loadCarriersSeed, setLoadCarriersSeed] = useState("");

  // jb-06: the SAVED ship date (not the live field) — trailer-group candidates match on it, and the
  // linked-job ship-date guard in handleSave compares against it.
  const [savedShipDate, setSavedShipDate] = useState<string | null>(null);

  const statusLocked = job?.status === "loading" || job?.status === "shipped";
  // jbr-02: the rules live in lib/board/permissions.ts (shared with the order panel), unchanged:
  // jb-02 / admin-07: delete needs `jobs.archive` edit (or admin), matching legacy DELETE /api/jobs; no
  // status restriction. Status changes need `jobs.status` edit. The server enforces both.
  // board-prints-02: prints follow the server gate (`jobs` edit on /v2/api/board), not jobs.archive.
  // jb-05: HB floor stock writes go through the same rule as delete.
  const {
    canManageCrew: canManageAssignees,
    canDeleteOrder,
    canChangeStatus,
    canEditPrints,
    canEditJob,
  } = boardPermissions(isAdmin, permissions);

  useEffect(() => {
    if (cutListBlobUrlRef.current) {
      try { URL.revokeObjectURL(cutListBlobUrlRef.current); } catch {}
      cutListBlobUrlRef.current = null;
    }
    setCutListError(null);
    setCutListDoc(null);
    setCutListOpen(false);
    setIncludeChunks(false);
    setSlipOpen(false);
    setConfirmingDelete(false);
    setDeleting(false);
    setDeleteError(null);
    setSavedLoadCount(1);
    setLoadTimesData(null);
    setLoadTimes([]);
    setLoadTimesSeed("");
    setLoadTimesError(null);
    setLoadCarriers(null);
    setLoadCarriersSeed("");
    setSavedShipDate(null);

    if (!jobId) {
      setJob(null);
      setLineItems([{ ...EMPTY_LINE }]);
      setAssignees([]);
      setAddingUserId("");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setJob(null);
    setLineItems([{ ...EMPTY_LINE }]);
    setAssignees([]);
    setSaveError(null);
    setDimsChecked(false);
    setLineChecked(false);
    setAssignError(null);

    (async () => {
      try {
        const boardRes = await fetch(`/v2/api/board/${jobId}`);
        const boardJson: BoardResponse = await boardRes.json();
        if (cancelled) return;
        if (!boardRes.ok || !boardJson.ok || !boardJson.job) {
          setLoadError(boardJson.error || "Couldn't load this order.");
          return;
        }
        // board-lines-01: normalize processes so the dirty snapshot and the picker agree.
        // jb-11: normalize priority + level ONCE here (v2/QB-created rows carry priority "") so the
        // dirty snapshot and the single Priority control agree from the start.
        const j = {
          ...boardJson.job,
          processes: parseProcesses(boardJson.job.processes),
          ...fromPriorityChoice(toPriorityChoice(boardJson.job.priority, boardJson.job.priority_level)),
        };
        setJob(j);
        setSavedLoadCount(Math.max(Number(j.load_count) || 1, 1));
        setSavedShipDate(j.ship_date ?? null);
        const lis = toOrderLineItems(boardJson.line_items);
        setLineItems(lis.length ? lis : [{ ...EMPTY_LINE }]);
        const snapshot = JSON.stringify({ ...j, line_items: lis });
        setOriginalSnapshot(snapshot);
        // dlv-03: best-effort — the order stays editable if the per-load times can't load.
        // mlc-02: the per-load carriers load alongside (same best-effort rule).
        const lcPromise = fetch(`/v2/api/orders/${jobId}/load-carriers`)
          .then(async (r) => {
            const lc = await r.json().catch(() => null);
            if (cancelled || !r.ok || !lc?.ok) return;
            const count = Math.max(Number(j.load_count) || 1, 1);
            const map = carriersFromPayload(lc.carriers || [], count);
            setLoadCarriers(map);
            setLoadCarriersSeed(carriersKey(map, count));
          })
          .catch(() => {});
        try {
          const ltRes = await fetch(`/v2/api/orders/${jobId}/load-times`);
          const ltJson = await ltRes.json();
          if (cancelled) return;
          if (ltRes.ok && ltJson.ok) {
            const data: LoadTimesData = ltJson;
            const drafts = draftsFromRows(data.times || [], Math.max(Number(j.load_count) || 1, 1));
            setLoadTimesData(data);
            setLoadTimes(drafts);
            setLoadTimesSeed(draftsKey(drafts));
          } else {
            setLoadTimesError("Delivery times unavailable.");
          }
        } catch {
          if (!cancelled) setLoadTimesError("Delivery times unavailable.");
        }
        await lcPromise;
      } catch {
        if (!cancelled) setLoadError("Network error — couldn't reach the server.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    if (!assignableUsersCache) {
      fetch("/api/assignable-users")
        .then((r) => r.json())
        .then((data) => {
          if (data?.ok) {
            const users = (data.users as AssignableUser[]) || [];
            assignableUsersCache = users;
            if (!cancelled) setAssignableUsers(users);
          }
        })
        .catch(() => {
          // Non-fatal — the panel still allows removing existing assignees without this list.
        });
    } else if (!cancelled) {
      setAssignableUsers(assignableUsersCache);
    }

    (async () => {
      try {
        const ar = await fetch(`/api/jobs/${jobId}/assignments`);
        const aj = await ar.json();
        if (!cancelled && ar.ok && aj?.ok) setAssignees(aj.assignees || []);
      } catch { /* non-fatal */ }
    })();

    return () => {
      cancelled = true;
      if (cutListBlobUrlRef.current) {
        try { URL.revokeObjectURL(cutListBlobUrlRef.current); } catch {}
        cutListBlobUrlRef.current = null;
      }
    };
  }, [jobId]);

  function updateLine(idx: number, patch: Partial<OrderLineItem>) {
    setLineItems((prev) => prev.map((li, i) => (i === idx ? { ...li, ...patch } : li)));
  }
  function addLine() {
    setLineItems((prev) => [...prev, { ...EMPTY_LINE }]);
  }
  function addPartLine(line: OrderLineItem) {
    setLineItems((prev) => {
      const onlyEmpty = prev.length === 1 && !prev[0].part_number && !prev[0].description && !prev[0].dimensions;
      return onlyEmpty ? [line] : [...prev, line];
    });
  }
  function removeLine(idx: number) {
    setLineItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  }

  function buildCurrentSnapshot(): string {
    if (!job) return "";
    const cur: any = {
      ...job,
      line_items: lineItems.map((li) => ({
        id: li.id ?? undefined,
        part_id: li.part_id ?? undefined,
        part_number: li.part_number,
        description: li.description,
        quantity: li.quantity,
        dimensions: li.dimensions,
        density: li.density,
        offload_seq: li.offload_seq ?? null, zone_label: li.zone_label ?? null, zone_bdft: li.zone_bdft ?? null,
      })),
    };
    return JSON.stringify(cur);
  }
  function isDirty(): boolean {
    if (!originalSnapshot) return false;
    return originalSnapshot !== buildCurrentSnapshot();
  }
  // dlv-03: unsaved per-load times also raise the banner (kept out of isDirty so they don't lock offload zones).
  const loadTimesDirty = !!loadTimesData && draftsKey(loadTimes) !== loadTimesSeed;
  const loadCarriersDirty = !!loadCarriers && carriersKey(loadCarriers, savedLoadCount) !== loadCarriersSeed;

  async function handleSave() {
    if (!job) return;
    // jb-06: legacy PUT /api/jobs rejects a ship-date change on a linked job (409
    // linked_ship_date_locked) but v2 PUT /v2/api/orders/:id does not enforce it yet (BACKLOG) —
    // stopgap client guard with legacy's exact message so the group's dates can't split.
    if (job.trailer_group_id && (job.ship_date || "") !== (savedShipDate || "")) {
      setSaveError("This job is linked to a trailer group — unlink it before changing the ship date.");
      return;
    }
    const dimsMsg = missingDimsMessage(lineItems);
    if (dimsMsg) { showDimsError(dimsMsg); return; }
    // ord-line-01: a live order needs Main Line or Blue Line (shipped jobs exempt, like the API).
    if (job.status !== "shipped" && !hasProductionLine(job.processes)) { showLineError(); return; }
    setSaving(true);
    setSaveError(null);
    try {
      const payload: any = {
        customer: job.customer ?? "",
        po_number: job.po_number ?? "",
        invoice_number: job.invoice_number ?? "",
        ship_date: job.ship_date ?? "",
        ship_day: job.ship_day ?? "",
        location: job.location ?? "",
        delivery_time: job.delivery_time ?? "",
        carrier: job.carrier ?? "",
        load_count: Number.isFinite(Number(job.load_count)) ? Number(job.load_count) : 1,
        total_bdft: Number.isFinite(Number(job.total_bdft)) ? Number(job.total_bdft) : 0,
        notes: job.notes ?? "",
        cutting_instructions: job.cutting_instructions ?? "",
        packing_instructions: job.packing_instructions ?? "",
        contact_name: job.contact_name ?? "",
        contact_phone: job.contact_phone ?? "",
        ship_to_company: job.ship_to_company ?? "",
        ship_to_attention: job.ship_to_attention ?? "",
        ship_to_street: job.ship_to_street ?? "",
        ship_to_street2: job.ship_to_street2 ?? "",
        ship_to_city: job.ship_to_city ?? "",
        ship_to_state: job.ship_to_state ?? "",
        ship_to_zip: job.ship_to_zip ?? "",
        status: job.status,
        ...fromPriorityChoice(toPriorityChoice(job.priority, job.priority_level)),
        source: job.source ?? "manual",
        processes: job.processes.map((p) => p.name),
        line_items: lineItems.map((li) => ({
          id: li.id || undefined,
          part_id: li.part_id || undefined,
          part_number: (li.part_number || "").trim(),
          description: (li.description || "").trim(),
          quantity: Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : 0,
          dimensions: (li.dimensions || "").trim(),
          density: li.density || "",
          offload_seq: li.offload_seq ?? null, zone_label: li.zone_label ?? null, zone_bdft: li.zone_bdft ?? null,
        })),
      };
      const res = await fetch(`/v2/api/orders/${job.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.code === "line_missing_dims") { showDimsError(data.error); return; }
        if (data.code === "line_required") { showLineError(); return; }
        setSaveError(data.error || "Couldn't save. Try again.");
        return;
      }
      // dlv-03: per-load times save after the order PUT, only when they changed. Rows past the
      // just-saved load count are dropped (the server deletes them too).
      if (loadTimesData && draftsKey(loadTimes) !== loadTimesSeed) {
        const savedCount = payload.load_count;
        try {
          const ltRes = await fetch(`/v2/api/orders/${job.id}/load-times`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ times: draftsToPut(loadTimes.filter((d) => d.load_number <= savedCount)) }),
          });
          const ltJson = await ltRes.json().catch(() => null);
          if (!ltRes.ok || !ltJson?.ok) throw new Error(ltJson?.error || `HTTP ${ltRes.status}`);
        } catch (e: any) {
          onSaved();
          setSaveError(`Order saved, but delivery times didn't: ${e?.message || "try again"}`);
          return;
        }
      }
      // mlc-02: per-load carriers save after the load times, only when they changed. Trimmed to the
      // just-saved load count; the server prunes values equal to the order carrier.
      if (loadCarriers && carriersKey(loadCarriers, savedLoadCount) !== loadCarriersSeed) {
        const savedCount = Math.max(Number(payload.load_count) || 1, 1);
        try {
          const lcRes = await fetch(`/v2/api/orders/${job.id}/load-carriers`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ carriers: carriersToPut(loadCarriers, savedCount) }),
          });
          const lcJson = await lcRes.json().catch(() => null);
          if (!lcRes.ok || !lcJson?.ok) throw new Error(lcJson?.error || `HTTP ${lcRes.status}`);
          const map = carriersFromPayload(lcJson.carriers || [], lcJson.load_count || savedCount);
          setLoadCarriers(map);
          setLoadCarriersSeed(carriersKey(map, savedLoadCount));
        } catch (e: any) {
          onSaved();
          setSaveError(`Order saved, but per-load carriers didn't: ${e?.message || "try again"}`);
          return;
        }
      }
      onSaved();
      onClose();
    } catch {
      setSaveError("Network error — couldn't reach the server.");
    } finally {
      setSaving(false);
    }
  }

  function handleClose() {
    onClose();
  }

  // jb-02: hard delete via the legacy endpoint (one source of server truth — no v2 delete route).
  async function handleDelete() {
    if (!jobId) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch("/api/jobs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: jobId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setDeleteError(data?.error || "Couldn't delete this order.");
        return;
      }
      onSaved();
      onClose();
    } catch {
      setDeleteError("Couldn't delete this order.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleToggleCutList() {
    if (!job) return;
    const opening = !cutListOpen;
    setCutListOpen(opening);
    if (!opening || cutListDoc) return;
    await buildCutListDoc(includeChunks);
  }

  // Builds the cut-list PDF into a blob URL. `include` is passed explicitly (not read from state)
  // so the checkbox handler can rebuild with the value it just set (cutlist-01).
  async function buildCutListDoc(include: boolean) {
    if (!job) return;
    setCutListLoading(true);
    setCutListError(null);
    try {
      const clJob: CutListJob = {
        id: job.id,
        invoice_number: job.invoice_number,
        ship_date: job.ship_date,
        customer: job.customer,
        ship_to_company: job.ship_to_company,
        ship_to_attention: job.ship_to_attention,
        ship_to_street: job.ship_to_street,
        ship_to_street2: job.ship_to_street2,
        ship_to_city: job.ship_to_city,
        ship_to_state: job.ship_to_state,
        ship_to_zip: job.ship_to_zip,
        carrier: job.carrier,
        line_items: lineItems.map<CutListLineItem>((li) => ({
          part_number: li.part_number,
          description: li.description,
          quantity: li.quantity,
          dimensions: li.dimensions,
          density: li.density,
        })),
        hb_chunk_breakdown: job.hb_chunk_breakdown,
        hb_chunk_plan: job.hb_chunk_plan,
      };
      const pdfBytes = await buildCutListPdf(clJob, { includeChunkBreakdown: include });
      const blob = new Blob([pdfBytes as BlobPart], { type: "application/pdf" });
      if (cutListBlobUrlRef.current) {
        try { URL.revokeObjectURL(cutListBlobUrlRef.current); } catch {}
      }
      const url = URL.createObjectURL(blob);
      cutListBlobUrlRef.current = url;
      setCutListDoc({ src: url, filename: `cut-list-${job.invoice_number || job.id}.pdf` });
    } catch {
      setCutListError("Couldn't generate the cut list. Please try again.");
    } finally {
      setCutListLoading(false);
    }
  }

  // cutlist-01: toggling the checkbox drops the cached PDF so the viewer always matches it; if
  // the viewer is open, rebuild right away with the new value.
  function handleIncludeChunksChange(next: boolean) {
    setIncludeChunks(next);
    if (cutListBlobUrlRef.current) {
      try { URL.revokeObjectURL(cutListBlobUrlRef.current); } catch {}
      cutListBlobUrlRef.current = null;
    }
    setCutListDoc(null);
    if (cutListOpen) void buildCutListDoc(next);
  }

  // jb-05: floor stock saved/cleared (an immediate write, independent of the main Save). Patch the
  // two server-owned fields into BOTH the job and the dirty snapshot so this never marks the form
  // dirty, then invalidate the cut list exactly like the job-change reset so the next open
  // rebuilds with the new chunk breakdown.
  // hbplan-02: chunk list saved / reverted (an immediate write, like floor stock). Same pattern as
  // handleFloorStockChanged: patch job + dirty snapshot, invalidate the cut list.
  function handleChunkPlanChanged(next: { hb_chunk_plan: string | null }) {
    setJob((prev) => (prev ? { ...prev, ...next } : prev));
    setOriginalSnapshot((prev) => {
      if (!prev) return prev;
      try { return JSON.stringify({ ...JSON.parse(prev), ...next }); } catch { return prev; }
    });
    if (cutListBlobUrlRef.current) {
      try { URL.revokeObjectURL(cutListBlobUrlRef.current); } catch {}
      cutListBlobUrlRef.current = null;
    }
    setCutListDoc(null);
    setCutListOpen(false);
    onSaved();
  }

  function handleFloorStockChanged(next: { hb_on_hand: string | null; hb_chunk_breakdown: string | null }) {
    setJob((prev) => (prev ? { ...prev, ...next } : prev));
    setOriginalSnapshot((prev) => {
      if (!prev) return prev;
      try { return JSON.stringify({ ...JSON.parse(prev), ...next }); } catch { return prev; }
    });
    if (cutListBlobUrlRef.current) {
      try { URL.revokeObjectURL(cutListBlobUrlRef.current); } catch {}
      cutListBlobUrlRef.current = null;
    }
    setCutListDoc(null);
    setCutListOpen(false);
    onSaved();
  }

  // jb-06: trailer group changed (immediate writes via legacy PUT /api/jobs). Re-read the
  // saved job and patch ONLY that field into the job and the dirty snapshot — re-running the
  // full load would wipe unsaved form edits — then refresh the board.
  async function handleLinksChanged() {
    if (!jobId) return;
    try {
      const res = await fetch(`/v2/api/board/${jobId}`);
      const data: BoardResponse = await res.json();
      if (res.ok && data.ok && data.job) {
        const next = { trailer_group_id: data.job.trailer_group_id ?? null };
        setJob((prev) => (prev ? { ...prev, ...next } : prev));
        setOriginalSnapshot((prev) => {
          if (!prev) return prev;
          try { return JSON.stringify({ ...JSON.parse(prev), ...next }); } catch { return prev; }
        });
      }
    } catch { /* non-fatal — the board refetch below still runs */ }
    onSaved();
  }

  // jb-07: offload zones written (immediate PUT /api/jobs/:id/zones). The edit modal's Save replaces
  // line items wholesale from local state, zone fields included — so refresh lineItems AND the dirty
  // snapshot from a fresh read, or the next Save would silently revert the zones. Safe to replace
  // lineItems outright: the zone controls are disabled while the form is dirty.
  async function handleZonesChanged() {
    if (!jobId) return;
    try {
      const res = await fetch(`/v2/api/board/${jobId}`);
      const data: BoardResponse = await res.json();
      if (res.ok && data.ok && data.job && job) {
        const nextJob = { ...job, offload_zones_enabled: !!data.job.offload_zones_enabled };
        const lis = toOrderLineItems(data.line_items);
        setJob(nextJob);
        setLineItems(lis.length ? lis : [{ ...EMPTY_LINE }]);
        setOriginalSnapshot(JSON.stringify({ ...nextJob, line_items: lis }));
      }
    } catch { /* non-fatal — the board refetch below still runs */ }
    onSaved();
  }

  async function handleAddAssignee() {
    if (!jobId || !addingUserId) return;
    setAssignError(null);
    try {
      const res = await fetch(`/api/jobs/${jobId}/assignments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: addingUserId }),
      });
      const data = await res.json();
      if (res.status === 403) {
        setAssignError("Manager access required to assign.");
        return;
      }
      if (!res.ok || !data.ok) {
        setAssignError(data.error || "Couldn't assign. Try again.");
        return;
      }
      setAddingUserId("");
      const added = assignableUsers.find((u) => u.id === addingUserId);
      if (added) setAssignees((prev) => [...prev, { user_id: added.id, name: added.name }]);
    } catch {
      setAssignError("Network error — couldn't reach the server.");
    }
  }
  async function handleRemoveAssignee(userId: string) {
    if (!jobId) return;
    setAssignError(null);
    try {
      const res = await fetch(`/api/jobs/${jobId}/assignments/${userId}`, { method: "DELETE" });
      const data = await res.json();
      if (res.status === 403) {
        setAssignError("Manager access required to assign.");
        return;
      }
      if (!res.ok || !data.ok) {
        setAssignError(data.error || "Couldn't remove. Try again.");
        return;
      }
      setAssignees((prev) => prev.filter((a) => a.user_id !== userId));
    } catch {
      setAssignError("Network error — couldn't reach the server.");
    }
  }

  const availableToAdd = assignableUsers.filter((u) => !assignees.some((a) => a.user_id === u.id));
  const slipDoc = job?.has_packing_slip
    ? { src: `/api/jobs/${job.id}/packing-slip`, filename: `packing-slip-${job.id}.pdf` }
    : null;

  return (
    <Modal isOpen={!!jobId} onClose={handleClose} title={job ? job.customer || "Edit order" : "Edit order"} size="xl">
      {loading && <p className="text-sm text-muted py-4">Loading order…</p>}

      {!loading && loadError && (
        <p className="text-sm text-[var(--warn-text)] py-4">{loadError}</p>
      )}

      {!loading && job && (
        <div className="space-y-4 max-h-[75vh] overflow-y-auto -mx-2 px-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span>{job.invoice_number ? `INV# ${job.invoice_number}` : "No INV#"}</span>
            {job.ship_to_city && (
              <span>
                {job.ship_to_city}
                {job.ship_to_state ? `, ${job.ship_to_state}` : ""}
              </span>
            )}
            {job.ship_date && <span>Ship {job.ship_date}</span>}
          </div>

          {saveError && (
            <div ref={saveErrorRef} role="alert" className="rounded-md border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] text-sm px-3 py-2">
              {saveError}
            </div>
          )}

          {(isDirty() || loadTimesDirty || loadCarriersDirty) && !saving && (
            <div className="rounded-md border border-[var(--brand)] bg-[var(--info-bg)] text-[var(--info-text)] text-sm px-3 py-2 flex items-center justify-between gap-3">
              <span>You have unsaved changes.</span>
              <button
                type="button"
                onClick={handleSave}
                className="min-h-[36px] px-3 rounded-md bg-[var(--brand)] text-white text-xs font-semibold cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
              >
                Save changes
              </button>
            </div>
          )}

          {/* Header — customer / PO / INV (3-col grid) */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Customer & order</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block">
                <span className={labelClass}>Customer</span>
                <input
                  type="text"
                  value={job.customer ?? ""}
                  onChange={(e) => setJob({ ...job, customer: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>PO number</span>
                <input
                  type="text"
                  value={job.po_number ?? ""}
                  onChange={(e) => setJob({ ...job, po_number: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>Invoice number</span>
                <input
                  type="text"
                  value={job.invoice_number ?? ""}
                  onChange={(e) => setJob({ ...job, invoice_number: e.target.value })}
                  className={inputClass}
                />
              </label>
            </div>
          </section>

          {/* Ship-to */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Ship-to</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className={labelClass}>Company</span>
                <input
                  type="text"
                  value={job.ship_to_company ?? ""}
                  onChange={(e) => setJob({ ...job, ship_to_company: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>Attention</span>
                <input
                  type="text"
                  value={job.ship_to_attention ?? ""}
                  onChange={(e) => setJob({ ...job, ship_to_attention: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className={labelClass}>Street</span>
                <input
                  type="text"
                  value={job.ship_to_street ?? ""}
                  onChange={(e) => setJob({ ...job, ship_to_street: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className={labelClass}>Street 2</span>
                <input
                  type="text"
                  value={job.ship_to_street2 ?? ""}
                  onChange={(e) => setJob({ ...job, ship_to_street2: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>City</span>
                <input
                  type="text"
                  value={job.ship_to_city ?? ""}
                  onChange={(e) => setJob({ ...job, ship_to_city: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>State</span>
                <input
                  type="text"
                  value={job.ship_to_state ?? ""}
                  onChange={(e) => setJob({ ...job, ship_to_state: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>ZIP</span>
                <input
                  type="text"
                  value={job.ship_to_zip ?? ""}
                  onChange={(e) => setJob({ ...job, ship_to_zip: e.target.value })}
                  className={inputClass}
                />
              </label>
            </div>
            <p className="text-[11px] text-muted">Changing any ship-to field clears the verified badge (set to &quot;unverified&quot; on save).</p>
          </section>

          {/* Ship date + Status + Priority */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Schedule</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block">
                <span className={labelClass}>Ship date</span>
                <input
                  type="date"
                  value={job.ship_date ?? ""}
                  onChange={(e) => setJob({ ...job, ship_date: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>Status</span>
                <select
                  value={job.status}
                  onChange={(e) => setJob({ ...job, status: e.target.value })}
                  disabled={statusLocked || !canChangeStatus}
                  title={statusLocked ? "Loading/shipped jobs can't be changed from the board." : !canChangeStatus ? "You don't have permission to change job status." : undefined}
                  className={`${inputClass} ${(statusLocked || !canChangeStatus) ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  {statusOptionsFor(job.status).map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
              <PrioritySelect
                value={toPriorityChoice(job.priority, job.priority_level)}
                onChange={(c) => setJob({ ...job, ...fromPriorityChoice(c) })}
                className={inputClass}
                labelClassName={labelClass}
              />
            </div>
          </section>

          {/* Carrier / Location / Load count / Total BDFT */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Shipping details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <label className="block">
                <span className={labelClass}>Carrier</span>
                <CarrierSelect
                  value={job.carrier ?? ""}
                  onChange={(v) => setJob({ ...job, carrier: v })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className={labelClass}>Location</span>
                <input
                  type="text"
                  value={job.location ?? ""}
                  onChange={(e) => setJob({ ...job, location: e.target.value })}
                  className={inputClass}
                />
              </label>
              <div>
                <label className="block">
                  <span className={labelClass}>Load count</span>
                  <input
                    type="number"
                    min={1}
                    value={job.load_count ?? 1}
                    onChange={(e) => setJob({ ...job, load_count: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
              </div>
              <label className="block">
                <span className={labelClass}>Total BDFT</span>
                <input
                  type="number"
                  min={0}
                  value={job.total_bdft ?? 0}
                  onChange={(e) => setJob({ ...job, total_bdft: Number(e.target.value) })}
                  className={inputClass}
                />
              </label>
            </div>
          </section>

          {/* dlv-03: per-load delivery times — one row per SAVED load; each row's day is that load's ship day (ship-days-01). */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Delivery times</h2>
            {loadTimesData ? (
              <LoadTimesEditor
                loadCount={savedLoadCount}
                shipDate={savedShipDate}
                assignedDays={loadTimesData.assigned_days || {}}
                value={loadTimes}
                onChange={setLoadTimes}
                carriers={loadCarriers ?? undefined}
                onCarriersChange={loadCarriers ? setLoadCarriers : undefined}
                defaultCarrier={job.carrier ?? ""}
              />
            ) : (
              <p className="text-sm text-muted">{loadTimesError || "Loading delivery times…"}</p>
            )}
            {Number(job.load_count ?? 1) !== savedLoadCount && (
              <p className="text-[11px] text-muted">Save the new load count, then reopen to set times for every load.</p>
            )}
          </section>

          {/* board-prints-02: uploads/deletes save immediately (like OrderLinksSection), not via Save. */}
          <JobPrintsSection jobId={job.id} canEdit={canEditPrints} mode="edit" />

          {/* jb-06: Trailer group — immediate-save links, after the schedule/shipping area (combo removed in combo-01) */}
          <OrderLinksSection
            jobId={job.id}
            shipDate={savedShipDate}
            trailerGroupId={job.trailer_group_id}
            boardJobs={boardJobs}
            canEdit={canEditJob}
            onChanged={handleLinksChanged}
          />

          {/* Notes */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Notes</h2>
            <textarea
              value={job.notes ?? ""}
              onChange={(e) => setJob({ ...job, notes: e.target.value })}
              rows={2}
              className={inputClass}
            />
          </section>

          {/* Cutting lines (board-lines-01) */}
          <section
            role="group"
            aria-labelledby="edit-processes-heading"
            aria-required={job.status !== "shipped" || undefined}
            aria-invalid={lineMissing || undefined}
            className={lineMissing ? "space-y-2 rounded-lg border-2 border-[var(--warn-border)] p-3" : "space-y-2"}
          >
            <h2 id="edit-processes-heading" className="text-sm font-semibold text-text">Cutting lines{job.status !== "shipped" ? " *" : ""}</h2>
            {lineMissing && <p className="text-xs font-semibold text-[var(--warn-text)]">{LINE_REQUIRED_MESSAGE}</p>}
            <ProcessPicker
              value={job.processes.map((p) => p.name)}
              onChange={(names) => setJob({ ...job, processes: mergeProcesses(names, job.processes) })}
            />
          </section>

          {/* Cutting / Packing instructions */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Instructions</h2>
            <label className="block">
              <span className={labelClass}>Cutting instructions</span>
              <textarea
                value={job.cutting_instructions ?? ""}
                onChange={(e) => setJob({ ...job, cutting_instructions: e.target.value })}
                rows={3}
                placeholder="Cutting-floor instructions — routing, taper notes, batch sizes…"
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className={labelClass}>Packing instructions</span>
              <textarea
                value={job.packing_instructions ?? ""}
                onChange={(e) => setJob({ ...job, packing_instructions: e.target.value })}
                rows={3}
                placeholder="Floor operator instructions — labeling, load on risers, QC requirements, unloading notes…"
                className={inputClass}
              />
            </label>
          </section>

          {/* jb-07: offload zones — immediate-save toggle + editor, locked while the form is dirty */}
          <OffloadZonesSection
            jobId={job.id}
            enabled={job.offload_zones_enabled}
            lineItems={lineItems}
            canEdit={canDeleteOrder}
            disabled={isDirty()}
            onChanged={handleZonesChanged}
          />

          {/* Line items — full editor (reuse EMPTY_LINE / addLine / removeLine / updateLine from OrderEntryForm) */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Line items</h2>
            <div className="space-y-3">
              {lineItems.map((li, idx) => (
                <div key={idx} className="rounded-lg border border-[var(--card-border)] p-3 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="block">
                      <span className={labelClass}>Part number</span>
                      <input
                        type="text"
                        value={li.part_number}
                        onChange={(e) => updateLine(idx, { part_number: e.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Description</span>
                      <input
                        type="text"
                        value={li.description}
                        onChange={(e) => updateLine(idx, { description: e.target.value })}
                        className={inputClass}
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
                    <label className="block">
                      <span className={labelClass}>Quantity</span>
                      <input
                        type="number"
                        min={0}
                        value={li.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Dimensions</span>
                      <input
                        type="text"
                        value={li.dimensions}
                        onChange={(e) => updateLine(idx, { dimensions: e.target.value })}
                        placeholder='e.g. 76 x 38 x 12'
                        aria-invalid={missingDimRows.has(idx + 1) || undefined}
                        className={missingDimRows.has(idx + 1) ? inputClass.replace("border-[var(--input-border)]", "border-2 border-[var(--danger-ink)]") : inputClass}
                      />
                    </label>
                    <label className="block">
                      <span className={labelClass}>Density</span>
                      <input
                        type="text"
                        value={li.density}
                        onChange={(e) => updateLine(idx, { density: e.target.value })}
                        placeholder="1.0 RC"
                        className={inputClass}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => removeLine(idx)}
                      disabled={lineItems.length <= 1}
                      aria-label="Remove line"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md border border-[var(--input-border)] text-muted hover:text-text hover:bg-[var(--ghost-bg)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={addLine}
                className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)]"
              >
                <Plus size={16} aria-hidden="true" />
                Add line
              </button>
              <button
                type="button"
                onClick={() => setPartsPickerOpen(true)}
                className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)]"
              >
                From parts library
              </button>
            </div>
          </section>

          {/* Assignees */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-text">Assigned</h2>
            {assignError && <p className="text-xs text-[var(--warn-text)]">{assignError}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {assignees.length === 0 && <span className="text-xs text-muted">Unassigned</span>}
              {assignees.map((a) => (
                <span
                  key={a.user_id}
                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full bg-[var(--ghost-bg)] text-xs font-medium text-text"
                >
                  {a.name}
                  {canManageAssignees && (
                    <button
                      type="button"
                      onClick={() => handleRemoveAssignee(a.user_id)}
                      aria-label={`Remove ${a.name}`}
                      className="min-w-[20px] min-h-[20px] inline-flex items-center justify-center rounded-full hover:bg-[var(--card-border)] cursor-pointer text-muted hover:text-text"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {canManageAssignees && availableToAdd.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <select
                    value={addingUserId}
                    onChange={(e) => setAddingUserId(e.target.value)}
                    className="min-h-[32px] rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] text-text text-xs px-2"
                  >
                    <option value="">+ Add…</option>
                    {availableToAdd.map((u) => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddAssignee}
                    disabled={!addingUserId}
                    className="min-h-[32px] px-2 rounded-md border border-[var(--input-border)] text-text text-xs font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Add
                  </button>
                </span>
              )}
            </div>
          </section>

          {/* jb-05: HB floor stock (renders nothing for non-HB orders) */}
          <HbFloorStockSection
            jobId={job.id}
            hbChunkBreakdown={job.hb_chunk_breakdown}
            hbOnHand={job.hb_on_hand}
            canEdit={canEditJob}
            onChanged={handleFloorStockChanged}
          />

          {/* hbplan-02: custom chunk list (renders nothing for non-HB orders) */}
          <HbChunkPlanSection
            jobId={job.id}
            hbChunkBreakdown={job.hb_chunk_breakdown}
            hbChunkPlan={job.hb_chunk_plan ?? null}
            canEdit={canEditJob}
            onChanged={handleChunkPlanChanged}
          />

          {/* Cut List dropdown viewer (lifted from OrderDetailModal) */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleToggleCutList}
              disabled={cutListLoading}
              className="flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[var(--link)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              aria-expanded={cutListOpen}
            >
              {cutListOpen ? <ChevronDown size={16} className="shrink-0" aria-hidden="true" /> : <ChevronRight size={16} className="shrink-0" aria-hidden="true" />}
              {cutListLoading ? "Generating Cut List…" : "Cut List"}
            </button>
            {job.hb_chunk_breakdown && (
              <CutListChunkToggle checked={includeChunks} onChange={handleIncludeChunksChange} disabled={cutListLoading} />
            )}
            {cutListOpen && cutListDoc && (
              <PdfViewer src={cutListDoc.src} filename={cutListDoc.filename} title="Cut list" />
            )}
            {cutListError && <p className="text-sm text-[var(--warn-text)]">{cutListError}</p>}
          </div>

          {/* Packing Slip dropdown viewer (lifted from OrderDetailModal) */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setSlipOpen((v) => !v)}
              disabled={!slipDoc}
              className="flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[var(--link)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              aria-expanded={slipOpen}
            >
              {slipOpen ? <ChevronDown size={16} className="shrink-0" aria-hidden="true" /> : <ChevronRight size={16} className="shrink-0" aria-hidden="true" />}
              Packing Slip
            </button>
            {!slipDoc && <p className="text-sm text-muted">No packing slip attached.</p>}
            {slipOpen && slipDoc && (
              <PdfViewer src={slipDoc.src} filename={slipDoc.filename} title="Packing slip" />
            )}
          </div>

          {/* Footer */}
          {confirmingDelete ? (
            <div role="alert" className="rounded-md border border-[var(--danger-bg)] p-3 space-y-3">
              <p className="text-sm text-text">
                Delete this order and everything attached to it — loading cards, BOLs, shipments, cutting
                records? This can&apos;t be undone.
              </p>
              {deleteError && <p className="text-sm text-[var(--warn-text)]">{deleteError}</p>}
              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => { setConfirmingDelete(false); setDeleteError(null); }}
                  disabled={deleting}
                  className="min-h-[44px] px-4 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="min-h-[44px] px-5 rounded-md bg-[var(--danger-bg)] text-[var(--danger-text)] text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50"
                >
                  {deleting ? "Deleting…" : "Delete permanently"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 pt-2">
              <div>
                {canDeleteOrder && (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    className="min-h-[44px] px-4 rounded-md border border-[var(--danger-bg)] text-[var(--danger-bg)] text-sm font-semibold cursor-pointer hover:bg-[var(--danger-bg)] hover:text-[var(--danger-text)]"
                  >
                    Delete order
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleClose}
                  className="min-h-[44px] px-4 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)]"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="min-h-[44px] px-5 rounded-md bg-[var(--brand)] text-white text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <PartsPicker
        isOpen={partsPickerOpen}
        onClose={() => setPartsPickerOpen(false)}
        onPick={addPartLine}
      />
    </Modal>
  );
}
