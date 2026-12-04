"use client";
// src/components/orders/desk/useBatchSlips.ts — ord-dash-03
// Batch packing-slip state for the Orders desk. Lives in OrderDesk (not in the panel) so it survives
// the panel unmounting — SlideOver unmounts its children while closed, and Fix swaps the batch panel
// for the single-order form and back. Pure row rules are in src/lib/orders/batch.ts.
// I/O:
//   - parse: one slip at a time in the browser (pdf.js memory), "Reading 3 of 12…";
//   - pre-check: POST /v2/api/orders/check-invoices after each parse wave and again right before Create;
//   - create: sequential; ship-to verify (decision 6 auto-accept, else "Needs address review"), then
//     POST /v2/api/orders with buildOrderPayload(rowDraftFields(row)) — exactly the form's payload.
//     Batch never PUTs load times or per-load carriers (the schedule sync owns them).
import { useCallback, useRef, useState } from "react";
import { parsePackingSlip } from "@/lib/packingSlip";
import { loadPartsLibrary, type Part } from "@/lib/partMatch";
import { buildOrderPayload, fileToBase64, prepareSlipLines } from "@/lib/orders/orderPayload";
import { applyShipToChoice, autoAcceptCorrection, hasFullShipTo, validateShipTo } from "@/lib/orders/shipTo";
import {
  createOutcome, fileRejection, invoicesToCheck, issueContext, newRow, pendingCount, rowDraftFields, rowsToCreate,
  summaryText, toggleLineForSelected, withIncludeDefaults, withInputs,
  type BatchRow, type ExistingInvoice, type Outcome,
} from "@/lib/orders/batch";

export type SlipRow = BatchRow<File>;

export interface BatchSlips {
  rows: SlipRow[];
  existing: ReadonlyMap<string, ExistingInvoice>;
  /** "Reading 3 of 12…" counters while a parse wave runs. */
  progress: { done: number; total: number } | null;
  rejections: string[];
  precheckError: string | null;
  creating: { done: number; total: number } | null;
  summary: string | null;
  confirmingClose: boolean;
  pending: number;
  addFiles: (files: FileList | File[]) => void;
  setRowInputs: (id: string, patch: Partial<Pick<SlipRow, "processes" | "carrier" | "customerPickup">>) => void;
  setInclude: (id: string, include: boolean) => void;
  toggleLine: (line: string) => void;
  remove: (id: string) => void;
  removeAll: () => void;
  dismissRejections: () => void;
  createAll: () => Promise<void>;
  markCreated: (id: string, job: { id: string }) => void;
  setConfirmingClose: (v: boolean) => void;
  clear: () => void;
}

const PARSE_FAILED = "Couldn't read this slip. Use Fix to enter it by hand, or remove it.";

export function useBatchSlips(onCreatedSome: () => void): BatchSlips {
  const [rows, setRows] = useState<SlipRow[]>([]);
  const rowsRef = useRef<SlipRow[]>([]);
  const [existing, setExisting] = useState<ReadonlyMap<string, ExistingInvoice>>(new Map());
  const existingRef = useRef<ReadonlyMap<string, ExistingInvoice>>(new Map());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const progressRef = useRef({ done: 0, total: 0 });
  const parsingRef = useRef(false);
  const [rejections, setRejections] = useState<string[]>([]);
  const [precheckError, setPrecheckError] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ done: number; total: number } | null>(null);
  const creatingRef = useRef(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const idRef = useRef(0);
  const genRef = useRef(0); // bumped by clear(): in-flight loops stop touching a discarded batch

  /** Every row change goes through here: keeps the ref in step and re-applies the include rule. */
  const update = useCallback((fn: (prev: SlipRow[]) => SlipRow[]) => {
    const next0 = fn(rowsRef.current);
    const next = withIncludeDefaults(next0, issueContext(next0, existingRef.current));
    rowsRef.current = next;
    setRows(next);
  }, []);
  const patchRow = useCallback(
    (id: string, fn: (r: SlipRow) => SlipRow) => update((prev) => prev.map((r) => (r.id === id ? fn(r) : r))),
    [update],
  );

  const precheck = useCallback(async () => {
    const gen = genRef.current;
    const invoices = invoicesToCheck(rowsRef.current);
    let map: Map<string, ExistingInvoice> = new Map();
    if (invoices.length) {
      try {
        const res = await fetch("/v2/api/orders/check-invoices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invoices }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`);
        map = new Map((body.existing as ExistingInvoice[]).map((e) => [e.invoice_number, e]));
        if (gen === genRef.current) setPrecheckError(null);
      } catch (e: any) {
        if (gen !== genRef.current) return;
        // Non-blocking: the create's own 409 is still the final duplicate guard.
        setPrecheckError(`Couldn't check for existing invoice numbers (${String(e?.message || e)}). Duplicates will still be refused on create.`);
        return;
      }
    }
    if (gen !== genRef.current) return;
    existingRef.current = map;
    setExisting(map);
    update((prev) => prev);
  }, [update]);

  const runParseQueue = useCallback(async () => {
    if (parsingRef.current) return;
    parsingRef.current = true;
    const gen = genRef.current;
    let parts: Part[] | null | undefined;
    try {
      for (;;) {
        if (gen !== genRef.current) return;
        const next = rowsRef.current.find((r) => r.parse === "pending");
        if (!next) break;
        patchRow(next.id, (r) => ({ ...r, parse: "reading" }));
        progressRef.current = { ...progressRef.current, done: progressRef.current.done + 1 };
        setProgress({ ...progressRef.current });
        let patch: Partial<SlipRow>;
        try {
          const result = await parsePackingSlip(next.file);
          if (!result.success) {
            patch = { parse: "failed", parseError: PARSE_FAILED };
          } else {
            if (parts === undefined) {
              try { parts = await loadPartsLibrary(); } catch { parts = null; }
            }
            const lines = result.data.line_items?.length ? prepareSlipLines(result.data.line_items, parts) : [];
            patch = { parse: "ok", prefill: result.data, lines, filename: result.filename };
          }
        } catch {
          patch = { parse: "failed", parseError: PARSE_FAILED };
        }
        if (gen !== genRef.current) return;
        patchRow(next.id, (r) => ({ ...r, ...patch }));
      }
    } finally {
      if (gen === genRef.current) parsingRef.current = false;
    }
    if (gen !== genRef.current) return;
    progressRef.current = { done: 0, total: 0 };
    setProgress(null);
    await precheck();
  }, [patchRow, precheck]);

  const addFiles = useCallback((files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    const rejected: string[] = [];
    const added: SlipRow[] = [];
    for (const f of list) {
      const why = fileRejection({ name: f.name, type: f.type, size: f.size }, rowsRef.current.length + added.length);
      if (why) rejected.push(why);
      else added.push(newRow(`slip-${++idRef.current}`, f, f.name));
    }
    setRejections(rejected);
    setSummary(null);
    if (!added.length) return;
    progressRef.current = { ...progressRef.current, total: progressRef.current.total + added.length };
    setProgress({ ...progressRef.current });
    update((prev) => [...prev, ...added]);
    void runParseQueue();
  }, [update, runParseQueue]);

  const createAll = useCallback(async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    const gen = genRef.current;
    setSummary(null);
    try {
      await precheck(); // in case something was entered meanwhile
      if (gen !== genRef.current) return;
      const queue = rowsToCreate(rowsRef.current, issueContext(rowsRef.current, existingRef.current));
      if (!queue.length) return;
      const outcomes: Outcome[] = [];
      setCreating({ done: 0, total: queue.length });
      for (let i = 0; i < queue.length; i++) {
        if (gen !== genRef.current) return;
        const row = rowsRef.current.find((r) => r.id === queue[i].id);
        if (!row) continue; // removed meanwhile
        setCreating({ done: i + 1, total: queue.length });
        patchRow(row.id, (r) => ({ ...r, outcome: { kind: "creating" } }));
        let outcome: Outcome;
        try {
          let base64 = "";
          try { base64 = await fileToBase64(row.file); } catch { /* the form saves without the bytes too */ }
          const payload = buildOrderPayload(rowDraftFields(row, base64));
          let review: Outcome | null = null;
          if (hasFullShipTo(payload) && !row.customerPickup) {
            const entered = { street: payload.ship_to_street, city: payload.ship_to_city, state: payload.ship_to_state, zip: payload.ship_to_zip };
            const result = await validateShipTo(payload);
            if (result.status === "corrected" && result.standardized) {
              if (autoAcceptCorrection({ ...entered, street2: "" }, result.standardized)) applyShipToChoice(payload, result, "use");
              else review = { kind: "address_review", entered, standardized: result.standardized };
            } else {
              applyShipToChoice(payload, result);
            }
          }
          if (review) {
            outcome = review;
          } else {
            const res = await fetch("/v2/api/orders", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            const body = await res.json().catch(() => null);
            outcome = createOutcome(res.status, body);
          }
        } catch {
          outcome = { kind: "failed", error: "Network error — couldn't reach the server." };
        }
        outcomes.push(outcome);
        if (gen !== genRef.current) return;
        patchRow(row.id, (r) => ({ ...r, outcome }));
      }
      setSummary(summaryText(outcomes));
      if (outcomes.some((o) => o.kind === "created")) onCreatedSome();
      await precheck();
    } finally {
      if (gen === genRef.current) {
        creatingRef.current = false;
        setCreating(null);
      }
    }
  }, [precheck, patchRow, onCreatedSome]);

  const clear = useCallback(() => {
    genRef.current++;
    parsingRef.current = false;
    creatingRef.current = false;
    progressRef.current = { done: 0, total: 0 };
    existingRef.current = new Map();
    rowsRef.current = [];
    setRows([]);
    setExisting(new Map());
    setProgress(null);
    setRejections([]);
    setPrecheckError(null);
    setCreating(null);
    setSummary(null);
    setConfirmingClose(false);
  }, []);

  return {
    rows,
    existing,
    progress,
    rejections,
    precheckError,
    creating,
    summary,
    confirmingClose,
    pending: pendingCount(rows),
    addFiles,
    setRowInputs: (id, patch) => patchRow(id, (r) => withInputs(r, patch)),
    setInclude: (id, include) => patchRow(id, (r) => ({ ...r, include, includeTouched: true })),
    toggleLine: (line) => update((prev) => toggleLineForSelected(prev, line)),
    remove: (id) => {
      // A slip removed before it was read leaves the "Reading n of N" wave.
      if (rowsRef.current.find((r) => r.id === id)?.parse === "pending" && progressRef.current.total > 0) {
        progressRef.current = { ...progressRef.current, total: progressRef.current.total - 1 };
        setProgress({ ...progressRef.current });
      }
      update((prev) => prev.filter((r) => r.id !== id));
    },
    removeAll: () => update((prev) => prev.filter((r) => r.outcome?.kind === "creating")),
    dismissRejections: () => setRejections([]),
    createAll,
    // First create wins: "New order" on the Fix form's success screen must not re-point this row.
    markCreated: (id, job) => patchRow(id, (r) => (r.outcome?.kind === "created" ? r : { ...r, outcome: { kind: "created", jobId: job.id } })),
    setConfirmingClose,
    clear,
  };
}
