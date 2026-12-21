"use client";
// inv-02 — "Deduct inventory" button + modal, shared by the Cross Cutter board and the Main / Blue Line
// board. The operator picks the block type (big tap buttons, remembered per tablet), types the block
// ID (the last `MM/DD-` refills) and taps Deduct, one block at a time. An ID that doesn't match the
// molding log, matches another type, or was already deducted asks to verify first (Fix the ID / Deduct
// anyway). The modal stays open for the next block and lists this sitting's blocks with Undo.
// It closes only through its own Done button.
import { useCallback, useEffect, useRef, useState } from "react";
import { PackageMinus } from "lucide-react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { normalizeBlockId } from "@/lib/cutting/blockIds";
import { formatEtClock, parseStoredUtc } from "@/lib/etDateTime";

const TYPE_KEY = "xpanda_deduct_type_v1";
const LINE_KEY = "xpanda_deduct_line_v1";
const PREFIX_KEY = "xpanda_deduct_prefix_v1";
const UNDO_MS = 15 * 60_000;

type Line = "main" | "blue";

interface Deduction {
  id: string;
  block_no: string;
  block_type: string;
  match_status: string;
  created_at: string;
  voided_at: string | null;
  can_undo: boolean;
}

interface Verify {
  status: "not_found" | "type_mismatch" | "already_used";
  block_no: string;
  block_type: string;
  matched_block_type: string | null;
  used_at: string | null;
  used_by: string | null;
}

interface Props {
  /** "cc" on the Cross Cutter; "line" on the Main / Blue Line board. */
  board: "cc" | "line";
  /** Line board: the line the operator is clocked into, if the board knows it. */
  sessionLine?: Line | null;
  showToast: (msg: string, ok?: boolean) => void;
  /** Called after a deduction or an undo (the Cross Cutter refreshes its counts). */
  onChanged?: () => void;
}

function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // storage blocked — the choice still holds for this visit
  }
}

const bigToggle =
  "touch-manipulation min-h-[56px] px-3 rounded-lg border-2 text-base font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const toggleOn = "border-[var(--info-text)] bg-[var(--info-bg)] text-[var(--info-text)]";
const toggleOff = "border-border bg-[var(--ghost-bg)] text-text hover:bg-[var(--border-light)]";
const ghostBtn =
  "min-h-[44px] px-4 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";
const primaryBtn =
  "min-h-[56px] px-5 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded text-base font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]";

export default function DeductInventory({ board, sessionLine = null, showToast, onChanged }: Props) {
  const { t } = useLang();
  const fill = (key: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(v), t(key));

  const [open, setOpen] = useState(false);
  const [types, setTypes] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [openRun, setOpenRun] = useState<{ assignment_id: string; label: string | null } | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [pickedLine, setPickedLine] = useState<Line | null>(null);
  const [blockId, setBlockId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [sitting, setSitting] = useState<Deduction[]>([]);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement>(null);

  const line: Line | null = board === "line" ? sessionLine ?? pickedLine : null;
  const apiBoard = board === "cc" ? "cc" : line;

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch("/v2/api/cutting/block-deductions");
      const data = await res.json();
      if (!data?.ok) throw new Error(data?.error);
      const list: string[] = data.block_types ?? [];
      setTypes(list);
      setOpenRun(data.open_run ?? null);
      const saved = readStore(TYPE_KEY);
      setType((cur) => (cur && list.includes(cur) ? cur : saved && list.includes(saved) ? saved : null));
    } catch {
      setLoadError(true);
    }
  }, []);

  function openModal() {
    setOpen(true);
    setSitting([]);
    setVerify(null);
    setError(null);
    setBusy(false);
    const prefix = readStore(PREFIX_KEY);
    setBlockId(prefix && /^\d{2}\/\d{2}-$/.test(prefix) ? prefix : "");
    const savedLine = readStore(LINE_KEY);
    setPickedLine(savedLine === "main" || savedLine === "blue" ? savedLine : null);
    load();
  }

  // Undo buttons disappear when their 15 minutes run out.
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [open]);

  function pickType(v: string) {
    setType(v);
    writeStore(TYPE_KEY, v);
    setVerify(null);
    inputRef.current?.focus();
  }
  function pickLine(l: Line) {
    setPickedLine(l);
    writeStore(LINE_KEY, l);
  }

  const normalized = normalizeBlockId(blockId);
  const canDeduct = !!type && !!apiBoard && !!normalized && !busy && types !== null;

  function verifyText(v: Verify): string {
    if (v.status === "not_found") return fill("deduct.verify.notFound", { no: v.block_no });
    if (v.status === "type_mismatch") {
      return fill("deduct.verify.typeMismatch", { no: v.block_no, found: v.matched_block_type ?? "?", picked: v.block_type });
    }
    return fill("deduct.verify.alreadyUsed", {
      no: v.block_no,
      time: formatEtClock(v.used_at) ?? "?",
      name: v.used_by ?? "?",
    });
  }

  async function deduct(confirm: boolean) {
    if (!type || !apiBoard || busy) return;
    const no = normalized ?? (verify ? verify.block_no : null);
    if (!no) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/v2/api/cutting/block-deductions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ board: apiBoard, block_type: type, block_no: no, ...(confirm ? { confirm: true } : {}) }),
      });
      const data = await res.json().catch(() => ({}) as any);
      if (data?.ok) {
        const d: Deduction = data.deduction;
        setSitting((s) => [d, ...s]);
        setVerify(null);
        const prefix = d.block_no.slice(0, 6); // "MM/DD-"
        writeStore(PREFIX_KEY, prefix);
        setBlockId(prefix);
        showToast(fill("deduct.toast.deducted", { no: d.block_no }));
        if (board === "cc" && data.assignment) {
          setOpenRun({ assignment_id: data.assignment.id, label: data.assignment.label });
        }
        onChanged?.();
        setTimeout(() => inputRef.current?.focus(), 0);
      } else if (data?.error === "deduct_verify") {
        setVerify(data as Verify);
      } else if (data?.error === "invalid_block_id") {
        setError(t("deduct.error.invalidId"));
      } else if (data?.error === "unknown_block_type") {
        setError(t("deduct.error.unknownType"));
        load();
      } else {
        setError(t("deduct.error.failed"));
      }
    } catch {
      setError(t("deduct.error.network"));
    } finally {
      setBusy(false);
    }
  }

  async function undo(d: Deduction) {
    if (undoing) return;
    setUndoing(d.id);
    try {
      const res = await fetch(`/v2/api/cutting/block-deductions/${d.id}/void`, { method: "POST" });
      const data = await res.json().catch(() => ({}) as any);
      if (data?.ok) {
        setSitting((s) => s.map((x) => (x.id === d.id ? { ...x, voided_at: data.voided_at, can_undo: false } : x)));
        showToast(fill("deduct.toast.undone", { no: d.block_no }));
        onChanged?.();
      } else {
        if (data?.error === "undo_expired" || data?.error === "already_undone") {
          setSitting((s) => s.map((x) => (x.id === d.id ? { ...x, can_undo: false } : x)));
        }
        showToast(
          data?.error === "undo_expired"
            ? t("deduct.error.undoExpired")
            : data?.error === "already_undone"
              ? t("deduct.error.alreadyUndone")
              : t("deduct.error.undoFailed"),
          false
        );
      }
    } catch {
      showToast(t("deduct.error.network"), false);
    } finally {
      setUndoing(null);
    }
  }

  function close() {
    setOpen(false);
    setVerify(null);
  }

  const undoAllowed = (d: Deduction) => {
    if (!d.can_undo || d.voided_at) return false;
    const made = parseStoredUtc(d.created_at);
    return made != null && now - made <= UNDO_MS;
  };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="touch-manipulation w-full min-h-[56px] px-4 flex items-center justify-center gap-2 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded-lg text-base font-semibold cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <PackageMinus size={20} aria-hidden="true" />
        {t("deduct.button")}
      </button>

      <Modal isOpen={open} onClose={close} title={t("deduct.title")} dismissible={false}>
        <div className="space-y-4">
          {board === "cc" && openRun && (
            <p className="rounded border border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-text)] px-3 py-2 text-sm">
              {fill("deduct.countsToward", { label: openRun.label ?? "—" })}
            </p>
          )}

          {board === "line" && (
            <div>
              <p className="block text-sm font-semibold text-text mb-1.5">{t("deduct.line")}</p>
              {sessionLine ? (
                <p className="text-base text-text">{t(sessionLine === "main" ? "deduct.line.main" : "deduct.line.blue")}</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {(["main", "blue"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={pickedLine === l}
                      onClick={() => pickLine(l)}
                      className={`${bigToggle} ${pickedLine === l ? toggleOn : toggleOff}`}
                    >
                      {t(l === "main" ? "deduct.line.main" : "deduct.line.blue")}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <p className="block text-sm font-semibold text-text mb-1.5">{t("deduct.blockType")}</p>
            {loadError ? (
              <div className="text-sm text-[var(--danger-ink)]">
                {t("deduct.error.loadTypes")}{" "}
                <button type="button" onClick={load} className="min-h-[44px] underline underline-offset-2 cursor-pointer">
                  {t("deduct.retry")}
                </button>
              </div>
            ) : types === null ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="min-h-[56px] rounded-lg bg-[var(--ghost-bg)] animate-pulse motion-reduce:animate-none" />
                ))}
              </div>
            ) : types.length === 0 ? (
              <p className="text-sm text-muted">{t("deduct.noTypes")}</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {types.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={type === v}
                    onClick={() => pickType(v)}
                    className={`${bigToggle} ${type === v ? toggleOn : toggleOff}`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            )}
          </div>

          {verify ? (
            <div role="alert" className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] px-4 py-3 space-y-3">
              <p className="text-base font-semibold">{verifyText(verify)}</p>
              <p className="text-sm">{t("deduct.verify.hint")}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setVerify(null);
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }}
                  className={ghostBtn}
                >
                  {t("deduct.verify.fix")}
                </button>
                <button type="button" disabled={busy} onClick={() => deduct(true)} className={`${primaryBtn} min-h-[44px]`}>
                  {busy ? t("deduct.saving") : t("deduct.verify.anyway")}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor="deduct-block-id" className="block text-sm font-semibold text-text mb-1.5">
                {t("deduct.blockId")}
              </label>
              <div className="flex gap-2">
                <input
                  id="deduct-block-id"
                  ref={inputRef}
                  value={blockId}
                  onChange={(e) => {
                    setBlockId(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canDeduct) {
                      e.preventDefault();
                      deduct(false);
                    }
                  }}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="MM/DD-XX"
                  className="flex-1 min-w-0 min-h-[56px] px-3 bg-[var(--input-bg)] border border-[var(--input-border)] rounded text-xl font-mono tabular-nums text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                />
                <button type="button" disabled={!canDeduct} onClick={() => deduct(false)} className={primaryBtn}>
                  {busy ? t("deduct.saving") : t("deduct.deduct")}
                </button>
              </div>
              {!type && types && types.length > 0 && <p className="mt-1.5 text-xs text-muted">{t("deduct.pickTypeFirst")}</p>}
              {board === "line" && !line && <p className="mt-1.5 text-xs text-muted">{t("deduct.pickLineFirst")}</p>}
              {error && <p role="alert" className="mt-1.5 text-sm text-[var(--danger-ink)]">{error}</p>}
            </div>
          )}

          {sitting.length > 0 && (
            <div>
              <p className="text-sm font-semibold text-text mb-1.5">
                {fill("deduct.sitting", { n: String(sitting.filter((d) => !d.voided_at).length) })}
              </p>
              <ul className="divide-y divide-border border border-border rounded">
                {sitting.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-3 min-h-[48px]">
                    <span className={`shrink-0 whitespace-nowrap font-mono tabular-nums text-base ${d.voided_at ? "line-through text-muted" : "text-text"}`}>
                      {d.block_no}
                    </span>
                    <span className="min-w-0 text-sm text-muted truncate">
                      {d.block_type}
                      {d.match_status !== "matched" && !d.voided_at ? ` · ${t(`deduct.status.${d.match_status}`)}` : ""}
                      {d.voided_at ? ` · ${t("deduct.undone")}` : ""}
                    </span>
                    <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-muted tabular-nums">{formatEtClock(d.created_at)}</span>
                    {undoAllowed(d) && (
                      <button type="button" disabled={undoing !== null} onClick={() => undo(d)} className={ghostBtn}>
                        {undoing === d.id ? t("deduct.saving") : t("deduct.undo")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button type="button" onClick={close} className={`${ghostBtn} min-w-[120px]`}>
              {t("deduct.done")}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
