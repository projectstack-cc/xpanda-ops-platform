"use client";
// Segmented Molding | Expansion board mirroring the physical XPanda Foam paper log: a session
// header opened once per sheet, then an inline append-row grid for repeated block/batch entry.
// Fully decoupled from jobs — no job_id anywhere in this surface.
//
// prod-a-03 (Group A): lot # replaces control #, silo/lot/operator now live per row, molding
// sheets carry one block type, block #/time/operator auto-fill, managed dropdowns with manager
// "+ Add new…", sheet delete (soft/purge), and full en/es/ht via the new LangSelect.
//
// prod-b-03 (Group B): Silos + Bead views, silo picker + switch prompts on the append row, received
// lot select + "+1 bag" on Expansion, read-only server-stamped lot on Molding, manager-only
// silo/lot row edits. Codes against prod-b-02's API contract.
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Clock, Pencil, Trash2 } from "lucide-react";
import { useLang } from "@/components/lang";
import NewSheetModal, { type SheetPrefill, type SheetVariant } from "./NewSheetModal";
import TodaySchedule from "./TodaySchedule";
import EditRowModal from "./EditRowModal";
import TransitionFields, {
  EMPTY_TRANSITION,
  rowToTransition,
  transitionBody,
  usableValue,
  type TransitionDraft,
  type UsableChoice,
} from "./TransitionFields";
import TransitionTag from "./TransitionTag";
import TransitionDecideModal from "./TransitionDecideModal";
import { withTransitions } from "@/lib/productionTransition";
import DeleteRowModal from "./DeleteRowModal";
import DeleteSheetModal from "./DeleteSheetModal";
import AddOptionModal, { type OptionKind } from "./AddOptionModal";
import SiloPickerModal from "./SiloPickerModal";
import SiloSwitchModal from "./SiloSwitchModal";
import SilosView from "./SilosView";
import BeadView from "./BeadView";
import RecipesView from "./RecipesView";
import HistoryView from "./HistoryView";
import RecipeDeviationBadge from "./RecipeDeviationBadge";
import ExpansionSheetPanel from "./ExpansionSheetPanel";
import { BUCKET_VOLUME_L, MOLDING_RECIPE_FIELDS, heatingDeviation, isRecipeDeviation, pcfFromBucket, type RecipeRow } from "@/lib/productionRecipes";
import { parseExpansionRecipe } from "@/lib/productionExpansionRecipe";
import { etDateKey, formatEtClock, parseStoredUtc } from "@/lib/etDateTime";
import { sheetClock } from "@/lib/productionHistory";
import { ageNoteText, ageOfSilo, limitNote } from "@/lib/productionSiloAging";
import { SkelBar, SkelRegion } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";
import CloseSheetModal from "./CloseSheetModal";
import ChangeoverModal, { type ChangeoverItem } from "./ChangeoverModal";
import ChangeoverChip, { changeText } from "./ChangeoverChip";
import {
  formatDensity, moldHeight, type ChangeoverCheck, type ChangeoverKind, type ChangeoverRequired,
} from "@/lib/productionChangeover";
import BagCounter from "./BagCounter";
import ReceiveLotModal from "./ReceiveLotModal";
import type { DescribeError } from "./ui";
import type { BeadLotRow, SiloRow } from "@/lib/productionSilos";
import {
  MOLDING_FIELDS,
  EXPANSION_FIELDS,
  fieldsFor,
  emptyRow,
  rowToValues,
  carryRow,
  type RowFieldDef,
  type OptionsData,
} from "./fields";

type BoardKind = "molding" | "expansion" | "silos" | "bead" | "history" | "recipes";
type SheetKind = "molding" | "expansion";

const BOARD_LABEL_KEY: Record<BoardKind, string> = {
  molding: "production.board.molding",
  expansion: "production.board.expansion",
  silos: "production.board.silos",
  bead: "production.board.bead",
  recipes: "production.board.recipes",
  history: "production.board.history",
};

interface MoldingSession {
  id: string;
  log_date: string;
  created_at: string; // started
  closed_at: string | null; // finished
  block_type: string | null;
  recipe_id?: string | null;
  recipe_version?: number | null;
  recipe_rc_pct_open?: number | null;
  recipe_rc_speed?: number | null;
  recipe_virgin_pct_open?: number | null;
  recipe_virgin_speed?: number | null;
  status: "open" | "closed";
  block_count: number; // good blocks (mold-01)
  transition_count: number;
  total_lbs: number;
}

interface MoldingBlock {
  id: string;
  block_no: string | null;
  block_size: string | null;
  silo: number | null;
  lot_no: string | null;
  rc_pct_open: number | null;
  rc_speed: number | null;
  virgin_pct_open: number | null;
  virgin_speed: number | null;
  mold_time: string | null;
  block_weight_lbs: number | null;
  operator_name: string | null;
  created_at: string;
  transition: number;
  transition_from: string | null;
  transition_usable: number | null;
  transition_note: string | null;
}

interface ExpansionSession {
  id: string;
  log_date: string;
  created_at: string; // started
  closed_at: string | null; // finished
  bead_supplier: string | null;
  bead_type: string | null;
  density: number | null;
  target_weight_g: number | null;
  recipe_id?: string | null;
  recipe_version?: number | null;
  recipe_density?: number | null;
  recipe_heating_time_s?: number | null;
  recipe_expansion_json?: string | null;
  bucket_volume_l?: number | null;
  status: "open" | "closed";
  batch_count: number;
  total_kg: number;
}

interface ExpansionBatch {
  id: string;
  lot_no: string | null;
  silo: number | null;
  weight_kg: number | null;
  heating_time_s: number | null;
  bucket_weight_g: number | null;
  operator_name: string | null;
  created_at: string;
}

interface TodaySummary {
  date: string;
  molding: {
    block_count: number;
    total_lbs: number;
    transition_count: number;
    silos: { silo: number | null; block_count: number; total_lbs: number; transition_count: number }[];
  };
  expansion: {
    batch_count: number;
    total_kg: number;
    silos: { silo: number | null; batch_count: number; total_kg: number }[];
  };
}

interface EditingRow {
  id: string;
  label: string;
  values: Record<string, string>;
  transition: TransitionDraft;
}

interface DeletingRow {
  id: string;
  label: string;
}

interface Props {
  canManage: boolean;
  isAdmin: boolean;
  userName: string;
}

const EMPTY_OPTIONS: OptionsData = { block_types: [], block_sizes: [], suppliers: [], bead_types: {} };

const CELL = "px-2 py-1.5 text-sm text-text whitespace-nowrap";
const HEAD = "px-2 py-1.5 text-xs font-semibold text-muted text-left whitespace-nowrap";
const INPUT =
  "w-full min-h-[40px] px-2 rounded border border-border bg-bg text-text text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

const ADD_NEW = "__add_new__";
// mold-02: closing a sheet whose last row is older than this says so first.
const CLOSE_NOTE_MS = 2 * 3_600_000;

const ERROR_KEY: Record<string, string> = {
  sheet_closed: "production.error.sheetClosed",
  sheet_not_found: "production.error.sheetNotFound",
  weight_required: "production.error.weightRequired",
  block_size_required: "production.error.blockSizeRequired",
  block_size_format: "production.error.blockSizeFormat",
  block_type_required: "production.error.blockTypeRequired",
  unknown_block_type: "production.error.unknownBlockType",
  unknown_block_size: "production.error.unknownBlockSize",
  unknown_bead_type: "production.error.unknownBeadType",
  option_exists: "production.error.optionExists",
  admin_only: "production.error.adminOnly",
  Unauthorized: "production.error.unauthorized",
  "Access denied.": "production.error.forbidden",
  silo_required: "production.error.siloRequired",
  lot_required: "production.error.lotRequired",
  lot_unknown: "production.error.lotUnknown",
  lot_sheet_mismatch: "production.error.lotSheetMismatch",
  silo_lot_mismatch: "production.error.siloLotMismatch",
  silo_not_fillable: "production.error.siloNotFillable",
  silo_not_moldable: "production.error.siloNotMoldable",
  silo_inactive: "production.error.siloInactive",
  silo_state_changed: "production.error.siloStateChanged",
  bad_transition: "production.error.badTransition",
  note_required: "production.error.noteRequired",
  nothing_to_undo: "production.error.nothingToUndo",
  manage_required: "production.error.manageRequired",
  silo_invalid: "production.error.siloInvalid",
  unknown_supplier: "production.error.unknownSupplier",
  bags_invalid: "production.error.bagsInvalid",
  label_invalid: "production.error.labelInvalid",
  lot_no_required: "production.error.lotNoRequired",
  lot_conflict: "production.error.lotConflict",
  coa_exists: "production.error.coaExists",
  coa_file_invalid: "production.error.coaFileInvalid",
  coa_delivery_required: "production.error.coaDeliveryRequired",
  coa_lines_invalid: "production.error.coaLinesInvalid",
  lot_immutable_field: "production.error.lotImmutableField",
  // prod-c-02 recipe codes (unknown_bead_type / unknown_block_type are mapped above).
  recipe_exists: "production.error.recipeExists",
  recipe_changed: "production.error.recipeChanged",
  recipe_not_found: "production.error.recipeNotFound",
  key_immutable: "production.error.keyImmutable",
  invalid_kind: "production.error.invalidKind",
  density_required: "production.error.densityRequired",
  heating_time_required: "production.error.heatingTimeRequired",
  invalid_param: "production.error.invalidParam",
  range_too_large: "production.error.rangeTooLarge",
  // prod-d-03: schedule codes + the expansion header density lock (prod-d-02).
  schedule_exists: "production.error.scheduleExists",
  schedule_not_found: "production.error.scheduleNotFound",
  schedule_changed: "production.error.scheduleChanged",
  invalid_plan_date: "production.error.invalidPlanDate",
  date_out_of_range: "production.error.dateOutOfRange",
  qty_invalid: "production.error.qtyInvalid",
  density_locked: "production.error.densityLocked",
  // mold-01: transition blocks.
  transition_from_required: "production.error.transitionFromRequired",
  transition_from_same: "production.error.transitionFromSame",
  transition_note_invalid: "production.error.transitionNoteInvalid",
  not_transition_block: "production.error.notTransitionBlock",
};

// Errors that mean our silos list is stale — refetch it automatically.
const SILO_REFETCH_ERRORS = new Set(["silo_state_changed", "silo_lot_mismatch", "silo_not_moldable"]);

const RECEIVE_NEW = "__receive_new__";

export default function ProductionBoard({ canManage, isAdmin, userName }: Props) {
  const { t } = useLang();
  const [board, setBoard] = useState<BoardKind>("molding");
  const [today, setToday] = useState<TodaySummary | null>(null);
  const [moldingSessions, setMoldingSessions] = useState<MoldingSession[]>([]);
  const [expansionSessions, setExpansionSessions] = useState<ExpansionSession[]>([]);
  const [selectedMoldingId, setSelectedMoldingId] = useState<string | null>(null);
  const [selectedExpansionId, setSelectedExpansionId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<MoldingBlock[]>([]);
  const [batches, setBatches] = useState<ExpansionBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const [blockRow, setBlockRow] = useState(emptyRow(MOLDING_FIELDS));
  const [batchRow, setBatchRow] = useState(emptyRow(EXPANSION_FIELDS));
  const [editingRow, setEditingRow] = useState<EditingRow | null>(null);
  const [deletingRow, setDeletingRow] = useState<DeletingRow | null>(null);
  const [deleteSheetOpen, setDeleteSheetOpen] = useState(false);
  const [options, setOptions] = useState<OptionsData>(EMPTY_OPTIONS);
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [sheetPrefill, setSheetPrefill] = useState<SheetPrefill | null>(null);
  const [addOptionRequest, setAddOptionRequest] = useState<{ kind: OptionKind; supplier?: string } | null>(null);
  const [injectedOption, setInjectedOption] = useState<{ field: "block_type" | "bead_type"; value: string } | null>(
    null
  );
  const inputRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});
  const [silos, setSilos] = useState<SiloRow[] | null>(null);
  const [silosError, setSilosError] = useState<string | null>(null);
  const [lots, setLots] = useState<BeadLotRow[]>([]);
  const [editLots, setEditLots] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<{ prev: SiloRow; next: SiloRow } | null>(null);
  const [switchActing, setSwitchActing] = useState(false);
  const [receiveFromRowOpen, setReceiveFromRowOpen] = useState(false);
  // mold-01: transition controls for the append row, the type molded before this sheet, and the
  // "Decide later" block being decided.
  const [transitionDraft, setTransitionDraft] = useState<TransitionDraft>(EMPTY_TRANSITION);
  const [previousType, setPreviousType] = useState<string | null>(null);
  // inv-01: the server's next block number (every sheet today), refreshed with the sheet's rows.
  const [suggestedBlockNo, setSuggestedBlockNo] = useState("");
  const [deciding, setDeciding] = useState<MoldingBlock | null>(null);
  // mold-02: which sheet the loaded rows belong to, per board, and a failed load.
  const [rowsFor, setRowsFor] = useState<Record<SheetKind, string | null>>({ molding: null, expansion: null });
  const [rowsError, setRowsError] = useState<Record<SheetKind, { id: string; code?: string } | null>>({
    molding: null,
    expansion: null,
  });
  const rowsReq = useRef<Record<SheetKind, number>>({ molding: 0, expansion: 0 });
  const seedPending = useRef<Record<SheetKind, boolean>>({ molding: false, expansion: false });
  const selectedRef = useRef<Record<SheetKind, string | null>>({ molding: null, expansion: null });
  selectedRef.current = { molding: selectedMoldingId, expansion: selectedExpansionId };
  const [closeNote, setCloseNote] = useState<string | null>(null); // last row's time, while asking
  // chk-03: the molding append row's size is required; shown under the dropdown until one is picked.
  const [sizeError, setSizeError] = useState(false);
  // chk-01: the sheet's saved checklists, and a row waiting on one (tied to the sheet it was saved on).
  const [changeoverChecks, setChangeoverChecks] = useState<Record<SheetKind, ChangeoverCheck[]>>({
    molding: [],
    expansion: [],
  });
  const [pendingChangeover, setPendingChangeover] = useState<{
    kind: SheetKind;
    sheetId: string;
    body: Record<string, unknown>;
    need: ChangeoverRequired;
  } | null>(null);

  const isSheetBoard = board === "molding" || board === "expansion";
  const sheetKind: SheetKind = board === "molding" ? "molding" : "expansion";
  const sessionsForBoard = board === "molding" ? moldingSessions : expansionSessions;
  const selectedId = board === "molding" ? selectedMoldingId : selectedExpansionId;
  const selectedMoldingSession = moldingSessions.find((s) => s.id === selectedMoldingId) ?? null;
  const selectedExpansionSession = expansionSessions.find((s) => s.id === selectedExpansionId) ?? null;
  const selectedSession = board === "molding" ? selectedMoldingSession : selectedExpansionSession;
  const isEditable = selectedSession?.status === "open";
  const rowsReady = selectedId !== null && rowsFor[sheetKind] === selectedId;
  const rowsFailed = rowsError[sheetKind]?.id === selectedId ? rowsError[sheetKind] : null;
  const rowsPending = isSheetBoard && selectedSession !== null && !rowsReady && !rowsFailed;
  const showRowsSkeleton = useShowSkeleton(rowsPending);
  const fields = fieldsFor(sheetKind);
  const appendFields = fields.filter((f) => f.auto !== "operator");
  const rowPath = board === "molding" ? "blocks" : "batches";
  const optionValues: Record<string, string[]> = { block_sizes: options.block_sizes };

  // The toggle is offered until the sheet has a good block; after that, a row is marked through Edit.
  const offerTransition = board === "molding" && isEditable && rowsReady && !blocks.some((b) => b.transition !== 1);
  const transitionOn = offerTransition && transitionDraft.on;

  function showToast(msg: string, ok = true) {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 4000);
  }

  function errorMessage(err: string | undefined, fallbackKey: string): string {
    if (err && ERROR_KEY[err]) return t(ERROR_KEY[err]);
    return t(fallbackKey);
  }

  // inv-01: a save answer's toast text; block_no_taken names the block that has the number.
  function saveErrorMessage(data: any, fallbackKey: string): string {
    if (data?.error === "block_no_taken") {
      return t("production.error.blockNoTaken")
        .replace("{no}", String(data.block_no ?? ""))
        .replace("{type}", String(data.block_type ?? "?"))
        .replace("{time}", String(data.mold_time ?? ""));
    }
    return errorMessage(data?.error, fallbackKey);
  }
  const describeError: DescribeError = errorMessage;

  const fetchSilos = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/production/silos");
      const data = await res.json();
      if (data.ok) {
        setSilos(data.silos);
        setSilosError(null);
      } else {
        setSilosError(errorMessage(data.error, "production.silo.loadFailed"));
      }
    } catch {
      setSilosError(t("production.error.networkError"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function replaceSilo(s: SiloRow | undefined | null) {
    if (!s) return;
    setSilos((cur) => (cur ? cur.map((x) => (x.silo_no === s.silo_no ? s : x)) : cur));
  }

  const fetchLots = useCallback(
    async (session: { id: string; bead_supplier: string | null; bead_type: string | null }) => {
      const q = new URLSearchParams({
        supplier: session.bead_supplier ?? "",
        bead_type: session.bead_type ?? "",
        session_id: session.id,
      });
      try {
        const res = await fetch(`/v2/api/production/bead-lots?${q.toString()}`);
        const data = await res.json();
        if (data.ok) setLots(data.lots);
        else showToast(errorMessage(data.error, "production.bead.loadFailed"), false);
      } catch {
        showToast(t("production.toast.networkError"), false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  function replaceLot(l: BeadLotRow) {
    setLots((cur) => cur.map((x) => (x.id === l.id ? { ...x, ...l } : x)));
  }

  const fetchToday = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/production/today");
      const data = await res.json();
      if (data.ok) setToday(data);
    } catch {
      // today strip is non-critical; a stale/missing strip isn't worth surfacing an error banner
    }
  }, []);

  const fetchOptions = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/production/options");
      const data = await res.json();
      if (data.ok) {
        setOptions({
          block_types: data.block_types ?? [],
          block_sizes: data.block_sizes ?? [],
          suppliers: data.suppliers ?? [],
          bead_types: data.bead_types ?? {},
        });
      }
    } catch {
      // options are refetched on demand elsewhere; a transient miss just leaves selects sparse
    }
  }, []);

  const fetchSessions = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [mRes, eRes] = await Promise.all([
        fetch("/v2/api/production/molding/sessions?days=30"),
        fetch("/v2/api/production/expansion/sessions?days=30"),
      ]);
      const [mData, eData] = await Promise.all([mRes.json(), eRes.json()]);
      if (mData.ok) setMoldingSessions(mData.sessions);
      else setError(errorMessage(mData.error, "production.error.loadMoldingFailed"));
      if (eData.ok) setExpansionSessions(eData.sessions);
      else if (mData.ok) setError(errorMessage(eData.error, "production.error.loadExpansionFailed"));
    } catch {
      setError(t("production.error.networkError"));
    } finally {
      if (!silent) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rows belong to the sheet in `rowsFor`; nothing is drawn under a header until they match (mold-02).
  // Per board: a request for a sheet that is no longer selected is never sent, so a save that
  // finishes late can't cancel the new sheet's request, and the latest request wins.
  const fetchRows = useCallback(async (kind: SheetKind, sessionId: string, seedCarry = false) => {
    if (selectedRef.current[kind] !== sessionId) return;
    const my = ++rowsReq.current[kind];
    // Remembered until rows arrive, so a refetch that overtakes the first load still seeds the row.
    if (seedCarry) seedPending.current[kind] = true;
    const current = () => my === rowsReq.current[kind] && selectedRef.current[kind] === sessionId;
    setRowsError((e) => ({ ...e, [kind]: null }));
    try {
      const res = await fetch(`/v2/api/production/${kind}/sessions/${sessionId}`);
      const data = await res.json();
      if (!current()) return;
      if (!data.ok) {
        setRowsError((e) => ({ ...e, [kind]: { id: sessionId, code: data.error } }));
        return;
      }
      const rows = kind === "molding" ? data.blocks ?? [] : data.batches ?? [];
      setChangeoverChecks((c) => ({ ...c, [kind]: data.changeover_checks ?? [] }));
      if (kind === "molding") {
        setBlocks(rows);
        setPreviousType(data.previous_block_type ?? null);
        setSuggestedBlockNo(typeof data.next_block_no === "string" ? data.next_block_no : "");
      } else setBatches(rows);
      setRowsFor((r) => ({ ...r, [kind]: sessionId }));
      if (seedPending.current[kind]) {
        seedPending.current[kind] = false;
        const seeded = carryRow(fieldsFor(kind), rows[rows.length - 1] ?? null);
        if (kind === "molding") setBlockRow((r) => ({ ...r, ...seeded }));
        else setBatchRow((r) => ({ ...r, ...seeded }));
      }
    } catch {
      if (current()) {
        setRowsError((e) => ({ ...e, [kind]: { id: sessionId } }));
      }
    }
  }, []);

  useEffect(() => {
    fetchSessions();
    fetchToday();
    fetchOptions();
  }, [fetchSessions, fetchToday, fetchOptions]);

  // Recipes are optional (prefill + session-bar summary + Recipes tab); a failed fetch keeps the
  // prior list silently.
  const fetchRecipes = useCallback(async () => {
    try {
      const res = await fetch("/v2/api/production/recipes");
      const data = await res.json();
      if (data.ok) setRecipes(data.recipes ?? []);
    } catch {
      // keep the prior list
    }
  }, []);

  useEffect(() => {
    fetchRecipes();
  }, [fetchRecipes]);

  // Silos: on mount / board switch, then every 30 s while a sheet board or the Silos view is up.
  useEffect(() => {
    if (board === "bead" || board === "recipes" || board === "history") return;
    fetchSilos();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") fetchSilos();
    }, 30_000);
    return () => clearInterval(id);
  }, [board, fetchSilos]);

  // Lots for the selected Expansion sheet (its supplier + bead type, with this sheet's bag count).
  const expSessionKey = selectedExpansionSession
    ? `${selectedExpansionSession.id}|${selectedExpansionSession.bead_supplier}|${selectedExpansionSession.bead_type}`
    : "";
  useEffect(() => {
    if (board !== "expansion" || !selectedExpansionSession) {
      setLots([]);
      return;
    }
    fetchLots(selectedExpansionSession);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, expSessionKey, fetchLots]);

  // Default the selected sheet to the open session (or the newest sheet if none open); keep the
  // current selection if it's still in the refreshed list.
  useEffect(() => {
    setSelectedMoldingId((cur) => {
      if (!moldingSessions.length) return null;
      if (cur && moldingSessions.some((s) => s.id === cur)) return cur;
      const open = moldingSessions.find((s) => s.status === "open");
      return (open ?? moldingSessions[0]).id;
    });
  }, [moldingSessions]);

  useEffect(() => {
    setSelectedExpansionId((cur) => {
      if (!expansionSessions.length) return null;
      if (cur && expansionSessions.some((s) => s.id === cur)) return cur;
      const open = expansionSessions.find((s) => s.status === "open");
      return (open ?? expansionSessions[0]).id;
    });
  }, [expansionSessions]);

  useEffect(() => {
    if (board === "molding") {
      if (selectedMoldingId) fetchRows("molding", selectedMoldingId, true);
      else setBlocks([]);
    } else if (board === "expansion") {
      if (selectedExpansionId) fetchRows("expansion", selectedExpansionId, true);
      else setBatches([]);
    }
  }, [board, selectedMoldingId, selectedExpansionId, fetchRows]);

  // The toggle always starts off on a sheet.
  useEffect(() => {
    setTransitionDraft(EMPTY_TRANSITION);
  }, [selectedMoldingId]);

  // chk-03: a new sheet starts with no size error showing.
  useEffect(() => {
    setSizeError(false);
  }, [selectedMoldingId]);

  // chk-01: a checklist for sheet A is dropped once another sheet is selected on that board.
  useEffect(() => {
    setPendingChangeover((p) => (p && selectedRef.current[p.kind] !== p.sheetId ? null : p));
  }, [selectedMoldingId, selectedExpansionId]);

  // Block # is the server's suggestion (inv-01: counts every sheet made today, restarts each date),
  // refreshed with the rows on every append, delete, and sheet change, never on a timer.
  useEffect(() => {
    if (board !== "molding") return;
    const next = suggestedBlockNo;
    setBlockRow((r) => (r.block_no === next ? r : { ...r, block_no: next }));
  }, [blocks, suggestedBlockNo, board]);

  // prod-c-02: a molding sheet with a recipe and no rows yet starts its append row from the recipe
  // setpoints; after the first block, carry-down takes over. Never overwrites a non-blank value.
  useEffect(() => {
    const s = selectedMoldingSession;
    if (board !== "molding" || !s?.recipe_id || rowsFor.molding !== s.id || blocks.length !== 0) return;
    const keys = Object.keys(MOLDING_RECIPE_FIELDS) as (keyof typeof MOLDING_RECIPE_FIELDS)[];
    setBlockRow((r) => {
      if (keys.some((k) => (r[k] ?? "") !== "")) return r;
      const next = { ...r };
      for (const k of keys) {
        const v = s[MOLDING_RECIPE_FIELDS[k]];
        if (v !== null && v !== undefined) next[k] = String(v);
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, blocks, rowsFor.molding, selectedMoldingSession?.id, selectedMoldingSession?.recipe_id]);

  function selectSheet(id: string) {
    if (board === "molding") setSelectedMoldingId(id);
    else setSelectedExpansionId(id);
  }

  async function switchUser() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // best-effort — the login page's own session check will catch a still-authenticated state
    }
    window.location.href = "/login.html?next=" + encodeURIComponent("/v2/production");
  }

  async function createSheet(fieldsBody: Record<string, string>) {
    setActing(true);
    try {
      const res = await fetch(`/v2/api/production/${board}/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fieldsBody),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(t("production.toast.sheetStarted"));
        setNewSheetOpen(false);
        setSheetPrefill(null);
        if (board === "molding") setSelectedMoldingId(data.session_id);
        else setSelectedExpansionId(data.session_id);
        await fetchSessions(true);
      } else {
        showToast(errorMessage(data.error, "production.toast.startSheetFailed"), false);
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
    } finally {
      setActing(false);
    }
  }

  function requestClose() {
    const last = rowsReady ? rows[rows.length - 1]?.created_at : undefined;
    const lastMs = parseStoredUtc(last);
    if (lastMs !== null && Date.now() - lastMs > CLOSE_NOTE_MS) {
      setCloseNote(sheetClock(last, etDateKey(new Date().toISOString())));
    } else closeSheet();
  }

  async function closeSheet() {
    if (!selectedSession) return;
    setActing(true);
    try {
      const res = await fetch(`/v2/api/production/${board}/sessions/${selectedSession.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "closed" }),
      });
      const data = await res.json();
      if (data.ok) {
        setCloseNote(null);
        showToast(t("production.toast.sheetClosed"));
        await fetchSessions(true);
        await fetchToday();
      } else {
        showToast(errorMessage(data.error, "production.toast.closeSheetFailed"), false);
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
    } finally {
      setCloseNote(null);
      setActing(false);
    }
  }

  async function reopenSheet() {
    if (!selectedSession) return;
    setActing(true);
    try {
      const res = await fetch(`/v2/api/production/${board}/sessions/${selectedSession.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "open" }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(t("production.toast.sheetReopened"));
        await fetchSessions(true);
      } else {
        showToast(errorMessage(data.error, "production.toast.reopenSheetFailed"), false);
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
    } finally {
      setActing(false);
    }
  }

  async function submitBlockRow() {
    const sheetId = selectedMoldingId;
    if (!sheetId) return;
    // chk-03: every block needs a size; the first block of a sheet starts blank, so it is picked here.
    if (!blockRow.block_size?.trim()) {
      setSizeError(true);
      inputRefs.current["block_size"]?.focus();
      return;
    }
    // lot_no is stamped server-side from the silo — never sent.
    const { lot_no: _ignoredLot, ...rowBody } = blockRow;
    // inv-01: an untouched suggestion goes blank, so the server numbers it (another sheet or midnight
    // may have moved the count since the suggestion was fetched).
    if (rowBody.block_no === suggestedBlockNo) rowBody.block_no = "";
    await postRow("molding", sheetId, {
      session_id: sheetId,
      ...rowBody,
      ...(transitionOn ? transitionBody(transitionDraft) : {}),
    });
  }

  async function submitBatchRow() {
    const sheetId = selectedExpansionId;
    if (!sheetId) return;
    await postRow("expansion", sheetId, { session_id: sheetId, ...batchRow });
  }

  // Saves one row. chk-01: a `changeover_required` answer opens the checklist for this sheet (only if
  // it is still the one on screen); Confirm resends the same body with the ticked items.
  async function postRow(kind: SheetKind, sheetId: string, body: Record<string, unknown>, items?: string[]) {
    const stillHere = () => selectedRef.current[kind] === sheetId;
    const dropPending = () => setPendingChangeover((p) => (p && p.sheetId === sheetId ? null : p));
    setActing(true);
    try {
      const res = await fetch(`/v2/api/production/${kind}/${kind === "molding" ? "blocks" : "batches"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(items ? { ...body, changeover: { items } } : body),
      });
      const data = await res.json();
      if (data.ok) {
        dropPending();
        if (kind === "molding") {
          if (stillHere()) {
            setBlockRow((r) => ({ ...carryRow(MOLDING_FIELDS, r), lot_no: data.lot_no ?? "" }));
            // The toggle and "from" stay for the next row; the decision and note belong to this block.
            setTransitionDraft((d) => ({ ...d, usable: "", note: "" }));
          }
        } else if (stillHere()) setBatchRow((r) => carryRow(EXPANSION_FIELDS, r));
        replaceSilo(data.silo);
        await Promise.all([fetchRows(kind, sheetId), fetchToday(), fetchSilos()]);
        if (stillHere()) inputRefs.current[kind === "molding" ? "block_weight_lbs" : "weight_kg"]?.focus();
      } else if (data.error === "changeover_required") {
        if (stillHere()) setPendingChangeover({ kind, sheetId, body, need: data as ChangeoverRequired });
        else dropPending();
      } else {
        dropPending();
        if (data.error === "block_size_required" && stillHere()) {
          setSizeError(true);
          inputRefs.current["block_size"]?.focus();
        }
        showToast(
          saveErrorMessage(data, kind === "molding" ? "production.toast.saveBlockFailed" : "production.toast.saveBatchFailed"),
          false
        );
        if (SILO_REFETCH_ERRORS.has(data.error)) fetchSilos();
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
    } finally {
      setActing(false);
    }
  }

  // chk-01: the checklist's change line and items, with the value to check beside each.
  function changeoverView(p: NonNullable<typeof pendingChangeover>): { change: string; items: ChangeoverItem[] } {
    const { need, body } = p;
    const siloNo = Number(body.silo) || null;
    const silo = siloNo !== null ? silos?.find((s) => s.silo_no === siloNo) ?? null : null;
    const siloName = silo ? silo.label : siloNo !== null ? `${t("production.field.silo")} ${siloNo}` : t("production.changeover.noSilo");
    const change = need.kinds.map((k) => changeText(t, k, need.from[k], need.to[k])).join(" · ");
    const sizeChanged = need.kinds.includes("molding_size");
    const items = need.items.map((key): ChangeoverItem => {
      if (p.kind === "expansion") {
        const s = expansionSessions.find((x) => x.id === p.sheetId);
        if (key === "recipe") {
          return {
            key,
            label: t("production.changeover.item.recipe"),
            value: s?.recipe_id
              ? `${s.bead_type ?? "—"} ${formatDensity(s.density)} · ${t("production.recipe.recipeV")}${s.recipe_version ?? "—"}`
              : t("production.changeover.noExpansionRecipe"),
          };
        }
        if (key === "new_silo") return { key, label: t("production.changeover.item.newSilo"), value: siloName };
      } else {
        const s = moldingSessions.find((x) => x.id === p.sheetId);
        if (key === "silo") {
          return {
            key,
            label: t("production.changeover.item.silo"),
            value: silo
              ? `${silo.label} · ${silo.bead_type ?? "—"} ${formatDensity(silo.density)} · ${t("production.field.lotNo")} ${silo.lot_no ?? "—"}`
              : siloName,
          };
        }
        if (key === "mold_height") {
          if (sizeChanged) {
            return {
              key,
              label: t("production.changeover.item.heightChanged"),
              value: t("production.changeover.heightChange")
                .replace("{from}", need.from.molding_size ?? "—")
                .replace("{to}", need.to.molding_size ?? "—"),
            };
          }
          const h = moldHeight(typeof body.block_size === "string" ? body.block_size : null);
          return {
            key,
            label: t("production.changeover.item.heightSet"),
            value: h === null ? "—" : t("production.changeover.height").replace("{h}", String(h)),
          };
        }
        if (key === "recipe") {
          return {
            key,
            label: t("production.changeover.item.moldRecipe"),
            value: s?.recipe_id
              ? `${t("production.recipe.recipeV")}${s.recipe_version ?? "—"}: RC ${s.recipe_rc_pct_open ?? "—"}% / ${
                  s.recipe_rc_speed ?? "—"
                } · Virgin ${s.recipe_virgin_pct_open ?? "—"}% / ${s.recipe_virgin_speed ?? "—"}`
              : t("production.changeover.noMoldingRecipe"),
          };
        }
      }
      return { key, label: key, value: "" };
    });
    return { change, items };
  }

  // Saved checklists of one row, and their change line.
  function rowChecks(rowId: string): ChangeoverCheck[] {
    return changeoverChecks[sheetKind].filter((c) => c.row_id === rowId);
  }
  function checksText(list: ChangeoverCheck[]): string {
    const order: ChangeoverKind[] = ["expansion", "molding_type", "molding_size"];
    return [...list]
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
      .map((c) => changeText(t, c.kind, c.from_value, c.to_value))
      .join(" · ");
  }

  function openEdit(row: MoldingBlock | ExpansionBatch) {
    const label =
      board === "molding"
        ? `${t("production.field.blockNo")} ${(row as MoldingBlock).block_no || row.id.slice(0, 8)}`
        : `${t("production.field.lotNo")} ${(row as ExpansionBatch).lot_no || row.id.slice(0, 8)}`;
    setEditingRow({
      id: row.id,
      label,
      values: rowToValues(fields, row),
      transition: board === "molding" ? rowToTransition(row as MoldingBlock) : EMPTY_TRANSITION,
    });
    setEditLots([]);
    if (canManage || isAdmin) {
      // Managers may correct lot_no: Expansion = lots of the sheet's supplier; Molding = all lots.
      const q = new URLSearchParams({ include_inactive: "1" });
      if (board === "expansion" && selectedExpansionSession?.bead_supplier) {
        q.set("supplier", selectedExpansionSession.bead_supplier);
      }
      fetch(`/v2/api/production/bead-lots?${q.toString()}`)
        .then((r) => r.json())
        .then((d) => {
          if (d.ok) setEditLots(Array.from(new Set((d.lots as BeadLotRow[]).map((l) => l.lot_no))));
        })
        .catch(() => setEditLots([]));
    }
  }

  function openDelete(row: MoldingBlock | ExpansionBatch) {
    const label =
      board === "molding"
        ? `${t("production.field.blockNo")} ${(row as MoldingBlock).block_no || row.id.slice(0, 8)}`
        : `${t("production.field.lotNo")} ${(row as ExpansionBatch).lot_no || row.id.slice(0, 8)}`;
    setDeletingRow({ id: row.id, label });
  }

  // Works on a closed sheet too: only the decision and the note are sent.
  // A save that finishes late only closes its own pop-up, not one opened on another sheet since.
  async function saveDecision(usable: UsableChoice, note: string) {
    if (!deciding) return;
    setActing(true);
    try {
      const res = await fetch(`/v2/api/production/molding/blocks/${deciding.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transition_usable: usableValue(usable), transition_note: note }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(t("production.transition.decisionSaved"));
        setDeciding((cur) => (cur === deciding ? null : cur));
        if (selectedMoldingId) await fetchRows("molding", selectedMoldingId);
      } else {
        showToast(errorMessage(data.error, "production.toast.updateRowFailed"), false);
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
    } finally {
      setActing(false);
    }
  }

  async function submitEditRow(values: Record<string, string>, transition: TransitionDraft) {
    if (!editingRow) return;
    const changed: Record<string, unknown> = {
      ...Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== (editingRow.values[k] ?? ""))),
      ...(board === "molding" ? transitionBody(transition, editingRow.transition) : {}),
    };
    if (!Object.keys(changed).length) {
      setEditingRow((cur) => (cur === editingRow ? null : cur));
      return;
    }
    setActing(true);
    try {
      const res = await fetch(`/v2/api/production/${board}/${rowPath}/${editingRow.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changed),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(t("production.toast.rowUpdated"));
        setEditingRow((cur) => (cur === editingRow ? null : cur));
        if (selectedId) await Promise.all([fetchRows(sheetKind, selectedId), fetchToday(), fetchSilos()]);
      } else {
        showToast(saveErrorMessage(data, "production.toast.updateRowFailed"), false);
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
    } finally {
      setActing(false);
    }
  }

  async function confirmDeleteRow() {
    if (!deletingRow) return;
    setActing(true);
    try {
      const res = await fetch(`/v2/api/production/${board}/${rowPath}/${deletingRow.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (data.ok) {
        showToast(t("production.toast.rowDeleted"));
        setDeletingRow((cur) => (cur === deletingRow ? null : cur));
        if (selectedId) await Promise.all([fetchRows(sheetKind, selectedId), fetchToday(), fetchSilos()]);
      } else {
        showToast(errorMessage(data.error, "production.toast.deleteRowFailed"), false);
        setDeletingRow((cur) => (cur === deletingRow ? null : cur));
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
      setDeletingRow((cur) => (cur === deletingRow ? null : cur));
    } finally {
      setActing(false);
    }
  }

  async function deleteSheet(hard: boolean) {
    if (!selectedSession) return;
    setActing(true);
    try {
      const url = `/v2/api/production/manage/sheets/${board}/${selectedSession.id}${hard ? "?hard=1" : ""}`;
      const res = await fetch(url, { method: "DELETE" });
      const data = await res.json();
      if (data.ok) {
        showToast(t(hard ? "production.toast.sheetPurged" : "production.toast.sheetHidden"));
        setDeleteSheetOpen(false);
        await Promise.all([fetchSessions(true), fetchToday()]);
      } else {
        showToast(errorMessage(data.error, "production.toast.deleteSheetFailed"), false);
      }
    } catch {
      showToast(t("production.toast.networkError"), false);
    } finally {
      setActing(false);
    }
  }

  const appendRow = board === "molding" ? blockRow : batchRow;
  const setAppendRow = board === "molding" ? setBlockRow : setBatchRow;

  function handleAddOptionRequest(kind: OptionKind, supplier?: string) {
    setAddOptionRequest({ kind, supplier });
  }

  function handleOptionAdded(value: string) {
    if (!addOptionRequest) return;
    if (addOptionRequest.kind === "block_size") {
      setBlockRow((r) => ({ ...r, block_size: value }));
    } else if (addOptionRequest.kind === "block_type") {
      setInjectedOption({ field: "block_type", value });
    } else if (addOptionRequest.kind === "bead_type") {
      setInjectedOption({ field: "bead_type", value });
    }
    showToast(t("production.toast.optionAdded"));
    fetchOptions();
    setAddOptionRequest(null);
  }

  // Picking a different silo than the one carried in the append row first asks whether the
  // carried silo is full (Expansion, silo filling) / empty (Molding, silo in use). Cancel aborts.
  function handlePickSilo(next: SiloRow) {
    setPickerOpen(false);
    const prevNo = Number(appendRow.silo) || null;
    if (prevNo && prevNo !== next.silo_no) {
      const prev = silos?.find((x) => x.silo_no === prevNo);
      const ask = prev && (sheetKind === "expansion" ? prev.state === "filling" : prev.state === "in_use");
      if (prev && ask) {
        setPendingSwitch({ prev, next });
        return;
      }
    }
    setAppendRow((r) => ({ ...r, silo: String(next.silo_no) }));
  }

  async function answerSwitch(yes: boolean) {
    if (!pendingSwitch) return;
    const { prev, next } = pendingSwitch;
    if (yes) {
      setSwitchActing(true);
      try {
        const res = await fetch(`/v2/api/production/silos/${prev.silo_no}/state`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ to: sheetKind === "expansion" ? "full" : "empty" }),
        });
        const data = await res.json();
        if (data.ok) {
          replaceSilo(data.silo);
        } else {
          // Someone else may already have reported it — tell the operator, refresh, carry on.
          showToast(errorMessage(data.error, "production.silo.stateFailed"), false);
          fetchSilos();
        }
      } catch {
        showToast(t("production.toast.networkError"), false);
        fetchSilos();
      } finally {
        setSwitchActing(false);
      }
    }
    setPendingSwitch(null);
    setAppendRow((r) => ({ ...r, silo: String(next.silo_no) }));
  }

  function displayValue(f: RowFieldDef, row: Record<string, any>): string {
    const v = row[f.key];
    return v === null || v === undefined || v === "" ? "—" : String(v);
  }

  const sheetRecipe = parseExpansionRecipe(selectedExpansionSession?.recipe_expansion_json);

  // prod-c-02: saved-row cell = displayValue + a "≠" badge when the value differs from the sheet's
  // recipe snapshot (exact, both non-null; expansion heating accepts any value inside the
  // snapshot's range), and a muted pcf line under the expansion bucket weight.
  function renderCell(f: RowFieldDef, row: Record<string, any>): React.ReactNode {
    const text = displayValue(f, row);
    if (board === "expansion" && f.key === "bucket_weight_g") {
      const pcf = pcfFromBucket(row.bucket_weight_g, selectedExpansionSession?.bucket_volume_l ?? BUCKET_VOLUME_L);
      return (
        <span className="inline-flex flex-col leading-tight font-mono tabular-nums">
          <span>{text === "—" ? text : `${text} g`}</span>
          {pcf !== null && (
            <span className="text-xs text-muted">
              {pcf.toFixed(2)} {t("production.unit.pcf")}
            </span>
          )}
        </span>
      );
    }
    if (board === "expansion" && f.key === "heating_time_s") {
      const dev = heatingDeviation(row.heating_time_s, sheetRecipe?.time.heating, selectedExpansionSession?.recipe_heating_time_s);
      return dev === null ? (
        text
      ) : (
        <span className="inline-flex items-center gap-1">
          {text}
          <RecipeDeviationBadge recipeValue={dev} />
        </span>
      );
    }
    if (board === "molding" && f.key === "block_no" && row.transition === 1) {
      return (
        <span className="inline-flex flex-col items-start gap-1 py-1">
          {text}
          <TransitionTag row={row} />
          {row.transition_usable === null && (
            <button
              type="button"
              onClick={() => setDeciding(row as MoldingBlock)}
              className="min-h-[44px] px-4 rounded border border-border bg-[var(--ghost-bg)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              {t("production.transition.decide")}
            </button>
          )}
        </span>
      );
    }
    // A transition block runs between two recipes, so it never gets the badge.
    const map: Record<string, string> = board === "molding" && row.transition !== 1 ? MOLDING_RECIPE_FIELDS : {};
    const recipeCol = map[f.key];
    const recipeValue = recipeCol ? (selectedSession as Record<string, any> | null)?.[recipeCol] : undefined;
    if (recipeCol && isRecipeDeviation(row[f.key], recipeValue)) {
      return (
        <span className="inline-flex items-center gap-1">
          {text}
          <RecipeDeviationBadge recipeValue={recipeValue} />
        </span>
      );
    }
    return text;
  }

  const rows: (MoldingBlock | ExpansionBatch)[] = board === "molding" ? blocks : batches;
  // chk-01: the sheet's own changeover (bead / density or block type), shown in the header.
  const sheetCheck = rowsReady
    ? changeoverChecks[sheetKind].find((c) => c.kind === "expansion" || c.kind === "molding_type") ?? null
    : null;
  const changeoverOpen =
    pendingChangeover !== null && board === pendingChangeover.kind && selectedId === pendingChangeover.sheetId;
  const changeoverShown = changeoverOpen && pendingChangeover ? changeoverView(pendingChangeover) : null;
  const submitAppendRow = board === "molding" ? submitBlockRow : submitBatchRow;
  const carriedSilo = silos?.find((x) => x.silo_no === Number(appendRow.silo)) ?? null;
  const siloLimit = board === "molding" && carriedSilo ? limitNote(ageOfSilo(carriedSilo, Date.now())) : null;
  const selectedLot = board === "expansion" ? lots.find((l) => l.lot_no === batchRow.lot_no) ?? null : null;

  // Board tabs in process order (rec-02). Recipes: managers only.
  const boardKinds: BoardKind[] = [
    "bead",
    ...(canManage || isAdmin ? (["recipes"] as BoardKind[]) : []),
    "expansion",
    "silos",
    "molding",
    "history",
  ];

  return (
    <div className="flex flex-col h-full">
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={[
            "fixed top-4 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded text-sm font-medium pointer-events-none",
            toast.ok
              ? "bg-[var(--success-bg)] text-[var(--success-text)]"
              : "bg-[var(--danger-bg)] text-[var(--danger-text)]",
          ].join(" ")}
        >
          {toast.msg}
        </div>
      )}

      {/* Segmented switch + language */}
      <div className="shrink-0 flex items-center justify-between gap-2 p-2 border-b border-border bg-surface no-print">
        <div className="flex flex-wrap gap-1">
          {boardKinds.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={board === k}
              onClick={() => setBoard(k)}
              className={[
                "flex-1 md:flex-none min-h-[44px] px-5 rounded text-sm font-semibold cursor-pointer",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                board === k
                  ? "bg-[var(--brand)] text-white"
                  : "bg-[var(--ghost-bg)] text-muted hover:text-text",
              ].join(" ")}
            >
              {t(BOARD_LABEL_KEY[k])}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {(canManage || isAdmin) && (
            <a
              href="/v2/production/schedule"
              className="inline-flex items-center min-h-[44px] px-5 rounded text-sm font-semibold cursor-pointer bg-[var(--ghost-bg)] text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              {t("production.schedule.link")}
            </a>
          )}
        </div>
      </div>

      {/* prod-d-03: today's schedule for this board, Start = prefilled New sheet */}
      {isSheetBoard && (
        <TodaySchedule
          kind={sheetKind}
          refreshKey={today}
          onStart={(p) => {
            setSheetPrefill(p);
            setNewSheetOpen(true);
          }}
        />
      )}

      {/* Made-today strip */}
      {today && isSheetBoard && (
        <div className="shrink-0 flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 border-b border-border bg-[var(--surface-2)] text-xs">
          <span className="font-semibold text-text">
            {t("production.today.heading")} ({today.date})
          </span>
          <span className="text-muted">
            {t("production.today.moldingLabel")}{" "}
            <span className="font-semibold text-text">
              {withTransitions(today.molding.block_count, today.molding.transition_count, t("production.transition.count"))}
            </span>{" "}
            {!today.molding.transition_count && t("production.today.blocksUnit")} ·{" "}
            <span className="font-semibold text-text">{today.molding.total_lbs.toFixed(1)}</span>{" "}
            {t("production.today.lbsUnit")}
          </span>
          {today.molding.silos.map((s) => (
            <span
              key={`m-${String(s.silo)}`}
              className="px-2 py-0.5 rounded-full bg-[var(--ghost-bg)] text-muted"
            >
              {t("production.today.silo")} {s.silo ?? "—"}:{" "}
              {withTransitions(s.block_count, s.transition_count, t("production.transition.count"))}{" "}
              {!s.transition_count && t("production.today.blkUnit")}
            </span>
          ))}
          <span className="text-muted">
            {t("production.today.expansionLabel")}{" "}
            <span className="font-semibold text-text">{today.expansion.batch_count}</span>{" "}
            {t("production.today.batchesUnit")} ·{" "}
            <span className="font-semibold text-text">{today.expansion.total_kg.toFixed(1)}</span>{" "}
            {t("production.today.kgUnit")}
          </span>
          {today.expansion.silos.map((s) => (
            <span
              key={`e-${String(s.silo)}`}
              className="px-2 py-0.5 rounded-full bg-[var(--ghost-bg)] text-muted"
            >
              {t("production.today.silo")} {s.silo ?? "—"}: {s.batch_count} {t("production.today.batchUnit")}
            </span>
          ))}
        </div>
      )}

      {board === "silos" ? (
        <div className="flex-1 overflow-y-auto">
          <SilosView
            silos={silos}
            error={silosError}
            canCorrect={canManage || isAdmin}
            onRetry={fetchSilos}
            onCorrected={(x) => {
              replaceSilo(x);
              showToast(t("production.silo.corrected"));
              fetchSilos();
            }}
            describeError={describeError}
          />
        </div>
      ) : board === "history" ? (
        <div className="flex-1 overflow-y-auto">
          <HistoryView options={options} describeError={describeError} />
        </div>
      ) : board === "recipes" ? (
        <div className="flex-1 overflow-y-auto">
          <RecipesView recipes={recipes} options={options} onChanged={fetchRecipes} onToast={showToast} describeError={describeError} />
        </div>
      ) : board === "bead" ? (
        <div className="flex-1 overflow-y-auto">
          <BeadView
            canManage={canManage || isAdmin}
            options={options}
            onOptionsChanged={fetchOptions}
            onToast={showToast}
            describeError={describeError}
          />
        </div>
      ) : loading ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="border border-border rounded px-4 py-3 animate-pulse motion-reduce:animate-none">
              <div className="h-4 bg-[var(--ghost-bg)] rounded w-40 mb-2" />
              <div className="h-3 bg-[var(--ghost-bg)] rounded w-24" />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {error && (
            <div className="px-4 py-4">
              <div className="border border-border rounded px-3 py-3 space-y-1.5">
                <p className="text-sm text-[var(--danger-bg)] font-medium">{error}</p>
                <button
                  type="button"
                  onClick={() => fetchSessions()}
                  className="text-xs text-muted underline underline-offset-2 cursor-pointer hover:text-text"
                >
                  {t("production.common.retry")}
                </button>
              </div>
            </div>
          )}

          {!error && (
            <div className="p-4 space-y-4">
              {/* Operator bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border border-border rounded px-4 py-3 bg-[var(--surface-2)]">
                <span className="text-sm text-text">
                  {t("production.session.loggingAs")} <span className="font-semibold">{userName}</span>
                </span>
                <button
                  type="button"
                  onClick={switchUser}
                  className="min-h-[44px] px-4 rounded border border-border bg-[var(--ghost-bg)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  {t("production.session.switchUser")}
                </button>
              </div>

              {/* Session bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border border-border rounded px-4 py-3">
                {selectedSession ? (
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                      <span className="font-semibold text-text">
                        {t(board === "molding" ? "production.board.molding" : "production.board.expansion")} —{" "}
                        {selectedSession.log_date}
                      </span>
                      {board === "molding" ? (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--ghost-bg)] text-text font-semibold text-xs">
                          {selectedMoldingSession?.block_type || "—"}
                        </span>
                      ) : (
                        <span className="text-muted">
                          {selectedExpansionSession?.bead_supplier || "—"} {selectedExpansionSession?.bead_type || ""}
                        </span>
                      )}
                      <span
                        className={[
                          "px-2 py-0.5 rounded-full text-xs font-semibold",
                          isEditable
                            ? "bg-[var(--success-bg)] text-[var(--success-text)]"
                            : "bg-[var(--ghost-bg)] text-muted",
                        ].join(" ")}
                      >
                        {t(isEditable ? "production.session.open" : "production.session.closed")}
                      </span>
                    </div>
                    {/* mold-02: start = when the sheet was started, finish = when it was closed */}
                    <p className="text-sm text-text">
                      {t("production.session.started").replace(
                        "{when}",
                        sheetClock(selectedSession.created_at, selectedSession.log_date) ?? "—"
                      )}
                      {selectedSession.closed_at && (
                        <>
                          {" · "}
                          {t("production.session.finished").replace(
                            "{when}",
                            sheetClock(selectedSession.closed_at, selectedSession.log_date) ?? "—"
                          )}
                        </>
                      )}
                    </p>
                    {/* chk-01: the sheet's changeover, once one is saved */}
                    {sheetCheck && (
                      <p className="text-sm text-text">
                        {t("production.changeover.sheetLine")
                          .replace("{name}", sheetCheck.checked_by_name || "—")
                          .replace("{when}", formatEtClock(sheetCheck.checked_at) ?? "—")
                          .replace("{change}", checksText(rowChecks(sheetCheck.row_id ?? "")))}
                      </p>
                    )}
                    {board === "molding" && (
                      <p className="text-xs text-muted">{t("production.session.blockTypeHint")}</p>
                    )}
                    {/* prod-c-02: recipe snapshot summary. Expansion heating time is shown, never prefilled. */}
                    {board === "molding" ? (
                      <p className="text-xs text-muted">
                        {selectedMoldingSession?.recipe_id ? (
                          <>
                            {t("production.recipe.recipeV")}
                            <span className="font-mono tabular-nums">{selectedMoldingSession.recipe_version}</span>: RC{" "}
                            <span className="font-mono tabular-nums">
                              {selectedMoldingSession.recipe_rc_pct_open ?? "—"}% / {selectedMoldingSession.recipe_rc_speed ?? "—"}
                            </span>{" "}
                            · Virgin{" "}
                            <span className="font-mono tabular-nums">
                              {selectedMoldingSession.recipe_virgin_pct_open ?? "—"}% /{" "}
                              {selectedMoldingSession.recipe_virgin_speed ?? "—"}
                            </span>
                          </>
                        ) : (
                          t("production.recipe.noRecipe")
                        )}
                      </p>
                    ) : sheetRecipe ? null : (
                      <p className="text-xs text-muted">
                        {t("production.recipe.density")}{" "}
                        <span className="font-mono tabular-nums">
                          {selectedExpansionSession?.density ?? "—"} {t("production.unit.pcf")}
                        </span>{" "}
                        · {t("production.recipe.target")}{" "}
                        <span className="font-mono tabular-nums">{selectedExpansionSession?.target_weight_g ?? "—"} g</span> ·{" "}
                        {selectedExpansionSession?.recipe_id ? (
                          <>
                            {t("production.recipe.recipeV")}
                            <span className="font-mono tabular-nums">{selectedExpansionSession.recipe_version}</span>,{" "}
                            {t("production.recipe.heating")}{" "}
                            <span className="font-mono tabular-nums">{selectedExpansionSession.recipe_heating_time_s ?? "—"} s</span>
                          </>
                        ) : (
                          t("production.recipe.noRecipe")
                        )}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted">{t("production.session.empty")}</p>
                )}
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  {sessionsForBoard.length > 0 && (
                    <select
                      aria-label={t("production.session.selectSheetAria")}
                      value={selectedId ?? ""}
                      onChange={(e) => selectSheet(e.target.value)}
                      className="max-w-full min-h-[44px] px-3 rounded border border-border bg-bg text-text text-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      {board === "molding"
                        ? moldingSessions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.log_date} · {s.block_type || "—"} ·{" "}
                              {withTransitions(s.block_count, s.transition_count, t("production.transition.count"))} ·{" "}
                              {t(s.status === "open" ? "production.session.open" : "production.session.closed")}
                            </option>
                          ))
                        : expansionSessions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.log_date} · {s.bead_supplier || "—"} {s.bead_type || ""} ·{" "}
                              {t(s.status === "open" ? "production.session.open" : "production.session.closed")}
                            </option>
                          ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => setNewSheetOpen(true)}
                    className="min-h-[44px] px-4 rounded border border-border bg-[var(--ghost-bg)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    {t("production.session.newSheet")}
                  </button>
                  {selectedSession && isEditable && (
                    <button
                      type="button"
                      disabled={acting || rowsPending}
                      onClick={requestClose}
                      className="min-h-[44px] px-4 rounded border border-border text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      {t("production.session.closeSheet")}
                    </button>
                  )}
                  {selectedSession && !isEditable && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={reopenSheet}
                      className="min-h-[44px] px-4 rounded border border-border text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      {t("production.session.reopen")}
                    </button>
                  )}
                  {selectedSession && (canManage || isAdmin) && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => setDeleteSheetOpen(true)}
                      className="min-h-[44px] px-4 rounded border border-[var(--danger-bg)] text-[var(--danger-bg)] text-sm font-semibold cursor-pointer hover:bg-[var(--danger-bg)]/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      {t("production.session.deleteSheet")}
                    </button>
                  )}
                </div>
              </div>

              {/* rec-02: the sheet's recipe snapshot; sheets without one keep the line above. */}
              {board === "expansion" && selectedExpansionSession && sheetRecipe && (
                <ExpansionSheetPanel
                  recipe={sheetRecipe}
                  version={selectedExpansionSession.recipe_version ?? null}
                  density={selectedExpansionSession.density}
                  targetG={selectedExpansionSession.target_weight_g}
                />
              )}

              {/* +1 bag (Expansion, open sheet, lot picked) */}
              {board === "expansion" && isEditable && rowsReady && selectedExpansionSession && selectedLot && (
                <BagCounter
                  lot={selectedLot}
                  sessionId={selectedExpansionSession.id}
                  onLotUpdated={replaceLot}
                  onError={(msg) => showToast(msg, false)}
                  describeError={describeError}
                />
              )}

              {/* mold-01: transition block controls for the next row */}
              {offerTransition && (
                <div className="border border-border rounded px-4 py-3">
                  <TransitionFields
                    value={transitionDraft}
                    onChange={setTransitionDraft}
                    blockTypes={options.block_types}
                    sheetType={selectedMoldingSession?.block_type ?? null}
                    previousType={previousType}
                    showHint
                  />
                </div>
              )}

              {rowsFailed && (
                <div role="alert" className="border border-border rounded px-4 py-3 flex flex-wrap items-center gap-3">
                  <p className="text-sm text-[var(--danger-ink)] font-medium">{errorMessage(rowsFailed.code, "production.session.rowsFailed")}</p>
                  <button
                    type="button"
                    onClick={() => fetchRows(sheetKind, rowsFailed.id)}
                    className="min-h-[44px] px-4 rounded border border-border bg-[var(--ghost-bg)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    {t("production.session.tryAgain")}
                  </button>
                </div>
              )}
              {showRowsSkeleton && (
                <SkelRegion label={t("production.session.rowsLoading")} className="border border-border rounded">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="h-11 px-3 flex items-center border-b border-border">
                      <SkelBar w={i === 0 ? "60%" : "85%"} />
                    </div>
                  ))}
                </SkelRegion>
              )}

              {/* Row grid */}
              {selectedSession && rowsReady && (
                <div className="overflow-x-auto border border-border rounded">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="border-b border-border bg-[var(--surface-2)]">
                        {board === "expansion" && <th className={HEAD}>{t("production.grid.rowIndex")}</th>}
                        {/* rec-03: when the batch was saved (created_at). Not a field — never sent or edited. */}
                        {board === "expansion" && <th className={HEAD}>{t("production.field.time")}</th>}
                        {fields.map((f) => (
                          <th key={f.key} className={HEAD}>
                            {t(f.labelKey)}
                            {/* chk-03: a molding block's size is required */}
                            {board === "molding" && f.key === "block_size" && isEditable && (
                              <span className="text-[var(--danger-ink)]" title={t("production.field.required")}>
                                {" *"}
                                <span className="sr-only">({t("production.field.required")})</span>
                              </span>
                            )}
                          </th>
                        ))}
                        {isEditable && <th className={HEAD}>{t("production.grid.actions")}</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, idx) => (
                        <tr key={row.id} className="border-b border-border">
                          {board === "expansion" && <td className={CELL}>{idx + 1}</td>}
                          {board === "expansion" && (
                            <td className={CELL + " font-mono tabular-nums"}>
                              {formatEtClock((row as ExpansionBatch).created_at) ?? "—"}
                            </td>
                          )}
                          {fields.map((f, fi) => {
                            // chk-01: the row saved with a checklist carries the Checked chip.
                            const checks = fi === 0 ? rowChecks(row.id) : [];
                            return (
                              <td key={f.key} className={CELL}>
                                {checks.length ? (
                                  <span className="inline-flex flex-col items-start gap-1 py-1">
                                    {renderCell(f, row)}
                                    <ChangeoverChip by={checks[0].checked_by_name} at={checks[0].checked_at} change={checksText(checks)} />
                                  </span>
                                ) : (
                                  renderCell(f, row)
                                )}
                              </td>
                            );
                          })}
                          {isEditable && (
                            <td className={CELL}>
                              <div className="flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEdit(row)}
                                  aria-label={t("production.grid.editAria")}
                                  className="w-11 h-11 flex items-center justify-center rounded text-muted hover:text-text hover:bg-[var(--ghost-bg)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                                >
                                  <Pencil size={16} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openDelete(row)}
                                  aria-label={t("production.grid.deleteAria")}
                                  className="w-11 h-11 flex items-center justify-center rounded text-muted hover:text-[var(--danger-bg)] hover:bg-[var(--ghost-bg)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                                >
                                  <Trash2 size={16} aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}

                      {/* mold-02: the picked silo's 60 h / 72 h flag. Re-read on the 30 s silo refresh. */}
                      {isEditable && siloLimit && carriedSilo && (
                        <tr>
                          <td colSpan={fields.length + 1} className="px-2 pt-2 pb-1">
                            <div
                              role="status"
                              className={[
                                "sticky left-2 w-fit max-w-[calc(100vw-4rem)] flex items-center gap-2 px-3 py-2 rounded border text-base font-semibold",
                                siloLimit.tone === "over"
                                  ? "bg-[var(--danger-bg)] text-[var(--danger-text)] border-[var(--danger-bg)]"
                                  : "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-border)]",
                              ].join(" ")}
                            >
                              {siloLimit.tone === "over" ? (
                                <AlertTriangle size={20} className="shrink-0" aria-hidden="true" />
                              ) : (
                                <Clock size={20} className="shrink-0" aria-hidden="true" />
                              )}
                              <span>
                                {carriedSilo.label} · {ageNoteText(siloLimit, t)}
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}

                      {isEditable && (
                        <tr className="sticky bottom-0 bg-surface border-t-2 border-border">
                          {board === "expansion" && <td className="px-2 py-1.5" />}
                          {board === "expansion" && (
                            <td className={CELL + " text-muted"}>{t("production.field.autoChip")}</td>
                          )}
                          {appendFields.map((f, i) => {
                            const isLast = i === appendFields.length - 1;
                            let control: React.ReactNode;

                            if (f.auto === "time") {
                              control = (
                                <span className="inline-flex min-h-[40px] items-center px-2 text-sm text-muted">
                                  {t("production.field.autoChip")}
                                </span>
                              );
                            } else if (f.auto === "lot") {
                              // Molding: the server stamps the lot from the silo — show it, never send it.
                              control = (
                                <span
                                  className="inline-flex min-h-[40px] items-center px-2 text-sm font-mono tabular-nums text-text"
                                  title={t("production.silo.lotFromSilo")}
                                >
                                  {carriedSilo?.lot_no ?? "—"}
                                </span>
                              );
                            } else if (f.input === "silo") {
                              control = (
                                <button
                                  type="button"
                                  onClick={() => setPickerOpen(true)}
                                  className={INPUT + " cursor-pointer text-left font-semibold whitespace-nowrap hover:bg-[var(--ghost-bg)]"}
                                >
                                  {appendRow.silo
                                    ? `${t("production.field.silo")} ${appendRow.silo}`
                                    : t("production.silo.pick")}
                                </button>
                              );
                            } else if (f.input === "lot") {
                              const known = lots.some((l) => l.lot_no === appendRow.lot_no);
                              control = (
                                <select
                                  ref={(el) => {
                                    inputRefs.current[f.key] = el;
                                  }}
                                  className={INPUT + " cursor-pointer min-w-[10rem]"}
                                  value={appendRow.lot_no}
                                  onChange={(e) => {
                                    if (e.target.value === RECEIVE_NEW) {
                                      setReceiveFromRowOpen(true);
                                      return;
                                    }
                                    setAppendRow((r) => ({ ...r, lot_no: e.target.value }));
                                  }}
                                >
                                  <option value="">{t("production.newSheet.selectPlaceholder")}</option>
                                  {lots.map((l) => (
                                    <option
                                      key={l.id}
                                      value={l.lot_no}
                                      className={l.on_hand < 0 ? "text-[var(--danger-bg)]" : undefined}
                                    >
                                      {l.lot_no} · {l.on_hand} {t("production.bead.bagsUnit")}
                                    </option>
                                  ))}
                                  {appendRow.lot_no && !known && (
                                    <option value={appendRow.lot_no}>
                                      {appendRow.lot_no} · {t("production.bead.notReceived")}
                                    </option>
                                  )}
                                  {(canManage || isAdmin) && (
                                    <option value={RECEIVE_NEW}>{t("production.bead.receiveNewOption")}</option>
                                  )}
                                </select>
                              );
                            } else if (f.input === "select") {
                              const opts = optionValues[f.optionsKey ?? ""] ?? [];
                              const showSizeError = board === "molding" && f.key === "block_size" && sizeError;
                              control = (
                                <span className="inline-flex flex-col gap-1">
                                <select
                                  ref={(el) => {
                                    inputRefs.current[f.key] = el;
                                  }}
                                  required={board === "molding" && f.key === "block_size"}
                                  aria-invalid={showSizeError || undefined}
                                  aria-describedby={showSizeError ? "block-size-error" : undefined}
                                  className={
                                    INPUT +
                                    " cursor-pointer" +
                                    (showSizeError ? " border-[var(--danger-ink)] ring-1 ring-[var(--danger-ink)]" : "")
                                  }
                                  value={appendRow[f.key]}
                                  onChange={(e) => {
                                    if (e.target.value === ADD_NEW) {
                                      handleAddOptionRequest("block_size");
                                      return;
                                    }
                                    if (f.key === "block_size" && e.target.value) setSizeError(false);
                                    setAppendRow((r) => ({ ...r, [f.key]: e.target.value }));
                                  }}
                                >
                                  <option value="">{t("production.newSheet.selectPlaceholder")}</option>
                                  {opts.map((v) => (
                                    <option key={v} value={v}>
                                      {v}
                                    </option>
                                  ))}
                                  {canManage && <option value={ADD_NEW}>{t("production.options.addNew")}</option>}
                                </select>
                                {showSizeError && (
                                  <span id="block-size-error" role="alert" className="text-xs font-semibold text-[var(--danger-ink)] whitespace-nowrap">
                                    {t("production.error.blockSizeRequired")}
                                  </span>
                                )}
                                </span>
                              );
                            } else {
                              control = (
                                <input
                                  ref={(el) => {
                                    inputRefs.current[f.key] = el;
                                  }}
                                  type={f.input}
                                  step={f.input === "number" ? "any" : undefined}
                                  placeholder={
                                    transitionOn && f.key === "block_weight_lbs"
                                      ? t("production.transition.optional")
                                      : f.placeholder
                                  }
                                  className={f.key === "block_weight_lbs" ? INPUT + " min-w-[6rem]" : INPUT}
                                  value={appendRow[f.key]}
                                  onChange={(e) => setAppendRow((r) => ({ ...r, [f.key]: e.target.value }))}
                                  onKeyDown={(e) => {
                                    if (isLast && e.key === "Enter" && !acting) submitAppendRow();
                                  }}
                                />
                              );
                            }

                            return (
                              <td key={f.key} className="px-2 py-1.5">
                                {isLast ? (
                                  <div className="flex gap-1">
                                    {control}
                                    <button
                                      type="button"
                                      disabled={acting}
                                      onClick={submitAppendRow}
                                      className="shrink-0 min-h-[40px] px-3 rounded bg-[var(--brand)] text-white text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                                    >
                                      {t("production.grid.add")}
                                    </button>
                                  </div>
                                ) : (
                                  control
                                )}
                              </td>
                            );
                          })}
                          <td />
                        </tr>
                      )}
                    </tbody>
                  </table>
                  {!isEditable && (
                    <p className="px-3 py-2 text-xs text-muted border-t border-border">
                      {t("production.grid.closedHint")}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <NewSheetModal
        isOpen={newSheetOpen}
        onClose={() => {
          setNewSheetOpen(false);
          setSheetPrefill(null);
        }}
        variant={board as SheetVariant}
        onSubmit={createSheet}
        acting={acting}
        options={options}
        canManage={canManage}
        onRequestAddOption={handleAddOptionRequest}
        injectedValue={injectedOption}
        onInjectedApplied={() => setInjectedOption(null)}
        recipes={recipes}
        prefill={sheetPrefill}
      />

      <EditRowModal
        isOpen={editingRow !== null}
        onClose={() => setEditingRow(null)}
        title={editingRow?.label ?? ""}
        size={board === "molding" ? "lg" : "md"}
        fields={fields}
        optionValues={optionValues}
        initialValues={editingRow?.values ?? {}}
        onSubmit={submitEditRow}
        acting={acting}
        canManage={canManage || isAdmin}
        lots={editLots}
        transition={
          board === "molding" && editingRow
            ? {
                initial: editingRow.transition,
                blockTypes: options.block_types,
                sheetType: selectedMoldingSession?.block_type ?? null,
                previousType,
              }
            : undefined
        }
      />

      <TransitionDecideModal block={deciding} acting={acting} onClose={() => setDeciding(null)} onSave={saveDecision} />

      <ChangeoverModal
        isOpen={changeoverShown !== null}
        change={changeoverShown?.change ?? ""}
        items={changeoverShown?.items ?? []}
        acting={acting}
        onConfirm={(keys) => {
          const p = pendingChangeover;
          if (p && selectedRef.current[p.kind] === p.sheetId) postRow(p.kind, p.sheetId, p.body, keys);
        }}
        onCancel={() => setPendingChangeover(null)}
      />

      <CloseSheetModal
        isOpen={closeNote !== null}
        variant={sheetKind}
        lastRowTime={closeNote ?? ""}
        acting={acting}
        onConfirm={closeSheet}
        onCancel={() => setCloseNote(null)}
      />

      <DeleteRowModal
        isOpen={deletingRow !== null}
        rowLabel={deletingRow?.label}
        acting={acting}
        onConfirm={confirmDeleteRow}
        onCancel={() => setDeletingRow(null)}
      />

      <DeleteSheetModal
        isOpen={deleteSheetOpen}
        sheetLabel={
          selectedSession
            ? board === "molding"
              ? `${selectedSession.log_date} · ${selectedMoldingSession?.block_type ?? "—"}`
              : `${selectedSession.log_date} · ${selectedExpansionSession?.bead_supplier ?? "—"} ${
                  selectedExpansionSession?.bead_type ?? ""
                }`
            : undefined
        }
        isAdmin={isAdmin}
        acting={acting}
        onHide={() => deleteSheet(false)}
        onPurge={() => deleteSheet(true)}
        onCancel={() => setDeleteSheetOpen(false)}
      />

      <SiloPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        mode={sheetKind}
        silos={silos}
        rowLotId={selectedLot?.id ?? null}
        selectedNo={Number(appendRow.silo) || null}
        blockType={selectedMoldingSession?.block_type ?? null}
        onPick={handlePickSilo}
      />

      <SiloSwitchModal
        isOpen={pendingSwitch !== null}
        variant={sheetKind}
        siloLabel={pendingSwitch?.prev.label ?? ""}
        acting={switchActing}
        onYes={() => answerSwitch(true)}
        onNo={() => answerSwitch(false)}
        onCancel={() => setPendingSwitch(null)}
      />

      <ReceiveLotModal
        isOpen={receiveFromRowOpen}
        onClose={() => setReceiveFromRowOpen(false)}
        options={options}
        onOptionsChanged={fetchOptions}
        prefill={{
          supplier: selectedExpansionSession?.bead_supplier,
          beadType: selectedExpansionSession?.bead_type,
        }}
        onReceived={(lot, created) => {
          setReceiveFromRowOpen(false);
          showToast(t(created ? "production.bead.receivedCreated" : "production.bead.receivedExisting"));
          if (selectedExpansionSession) fetchLots(selectedExpansionSession);
          setBatchRow((r) => ({ ...r, lot_no: lot.lot_no }));
        }}
        describeError={describeError}
      />

      <AddOptionModal
        isOpen={addOptionRequest !== null}
        onClose={() => setAddOptionRequest(null)}
        kind={addOptionRequest?.kind ?? "block_type"}
        supplier={addOptionRequest?.supplier}
        onAdded={handleOptionAdded}
      />
    </div>
  );
}
