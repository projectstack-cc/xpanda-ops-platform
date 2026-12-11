"use client";
import { useState } from "react";
import { ChevronUp, ChevronDown, Pencil, Trash2, Plus } from "lucide-react";
import { LineStatusPill } from "@/components/StatusPill";
import type { CcAssignment, MyOpen } from "./ChunkBoard";

interface Props {
  assignments: CcAssignment[];
  canManage: boolean;
  myOpen: MyOpen | null;
  acting: boolean;
  onStart: (id: string) => void;
  onStop: (id: string, label: string) => void;
  onComplete: (id: string, label: string) => void;
  onCreate: (label: string, targetChunks: number, sizeText: string) => void;
  onEdit: (id: string, patch: { label?: string; target_chunks?: number; size_text?: string }) => void;
  onDelete: (id: string) => void;
  onReorder: (order: string[]) => void;
  /** cc-tally-01: the running operator's Tally (+1) / undo (−1). Advisory; the block IDs stay official. */
  onTally: (id: string, delta: 1 | -1) => void;
}

export default function CrossCutterQueue({
  assignments,
  canManage,
  myOpen,
  acting,
  onStart,
  onStop,
  onComplete,
  onCreate,
  onEdit,
  onDelete,
  onReorder,
  onTally,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editTarget, setEditTarget] = useState("");
  const [editSize, setEditSize] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newTarget, setNewTarget] = useState("");
  const [newSize, setNewSize] = useState("");
  const [formOpen, setFormOpen] = useState(false);

  function startEdit(a: CcAssignment) {
    setEditingId(a.id);
    setEditLabel(a.label);
    setEditTarget(String(a.target_chunks));
    setEditSize(a.size_text ?? "");
  }

  function saveEdit(id: string) {
    const target = parseInt(editTarget, 10);
    onEdit(id, {
      label: editLabel.trim() || undefined,
      target_chunks: !isNaN(target) && target >= 0 ? target : undefined,
      size_text: editSize.trim(), // "" clears it
    });
    setEditingId(null);
  }

  function move(index: number, dir: -1 | 1) {
    const next = index + dir;
    if (next < 0 || next >= assignments.length) return;
    const order = assignments.map((a) => a.id);
    [order[index], order[next]] = [order[next], order[index]];
    onReorder(order);
  }

  function submitNew() {
    const target = parseInt(newTarget, 10);
    if (!newLabel.trim() || isNaN(target) || target < 0) return;
    onCreate(newLabel.trim(), target, newSize.trim());
    setNewLabel("");
    setNewTarget("");
    setNewSize("");
    setFormOpen(false);
  }

  return (
    <div>
      {canManage && (
        <div className="border-b border-border px-4 py-3">
          {!formOpen ? (
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-medium cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <Plus size={15} aria-hidden="true" />
              New assignment
            </button>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor="new-cc-label" className="block text-xs font-medium text-muted mb-1">
                  Label
                </label>
                <input
                  id="new-cc-label"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="e.g. Order #4821 — 2&quot; blocks"
                  className="min-h-[44px] w-56 rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              </div>
              <div>
                <label htmlFor="new-cc-target" className="block text-xs font-medium text-muted mb-1">
                  Target blocks
                </label>
                <input
                  id="new-cc-target"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={newTarget}
                  onChange={(e) => setNewTarget(e.target.value)}
                  className="min-h-[44px] w-28 rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              </div>
              <div>
                <label htmlFor="new-cc-size" className="block text-xs font-medium text-muted mb-1">
                  Size <span className="font-normal">(optional)</span>
                </label>
                <input
                  id="new-cc-size"
                  value={newSize}
                  maxLength={60}
                  onChange={(e) => setNewSize(e.target.value)}
                  placeholder="e.g. 174/24 (82/82)"
                  className="min-h-[44px] rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent)] w-44"
                />
              </div>
              <button
                type="button"
                disabled={acting}
                onClick={submitNew}
                className="min-h-[44px] px-4 py-2 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setNewLabel("");
                  setNewTarget("");
                  setNewSize("");
                }}
                className="min-h-[44px] px-4 py-2 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {assignments.length === 0 && (
        <p className="px-4 py-6 text-sm text-muted">
          No block assignments queued
          {canManage ? " — add one above." : " — check with a supervisor."}
        </p>
      )}

      {assignments.map((a, index) => {
        const isMine = myOpen?.board === "cc" && myOpen.ref_id === a.id;
        const isBusyByOther = !!a.busy_by && !isMine;
        // cc-tally-01: live countdown while a run is open (anyone can see it; only the runner taps).
        const runOpen = isMine || isBusyByOther;
        const runTally = a.run_tally ?? 0;
        const left = a.target_chunks - a.qty_done - runTally;
        const isEditing = editingId === a.id;
        const isDeleting = deletingId === a.id;

        return (
          <div key={a.id} className="border-b border-border px-4 py-4 last:border-b-0">
            {isEditing ? (
              <div className="flex flex-wrap items-end gap-2 mb-2">
                <input
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  className="min-h-[44px] flex-1 min-w-[10rem] rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={editTarget}
                  onChange={(e) => setEditTarget(e.target.value)}
                  aria-label="Target blocks"
                  className="min-h-[44px] w-24 rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
                <input
                  value={editSize}
                  maxLength={60}
                  onChange={(e) => setEditSize(e.target.value)}
                  placeholder="e.g. 174/24 (82/82)"
                  aria-label="Size"
                  className="min-h-[44px] rounded border border-[var(--input-border)] bg-[var(--input-bg)] text-text px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent)] w-44"
                />
                <button
                  type="button"
                  onClick={() => saveEdit(a.id)}
                  className="min-h-[44px] px-3 py-2 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="min-h-[44px] px-3 py-2 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 mb-2">
                <div className="min-w-0">
                  <span className="font-medium text-sm text-text">{a.label}</span>
                  <span className="ml-2 font-mono tabular-nums text-xs text-muted">
                    {a.qty_done}/{a.target_chunks} blocks
                  </span>
                  {runOpen && a.target_chunks > 0 && (
                    // cc-tally-01: advisory "X left" (target − qty_done − run tally); over-target is allowed.
                    <span
                      className={`ml-2 inline-block px-2 py-0.5 rounded font-mono tabular-nums text-sm font-bold ${
                        left <= 0
                          ? "bg-[var(--success-bg)] text-[var(--success-text)]"
                          : "bg-[var(--info-bg)] text-[var(--info-text)]"
                      }`}
                    >
                      {left <= 0 ? "Target reached" : `${Math.max(left, 0)} left`}
                    </span>
                  )}
                  {a.size_text && <p className="text-xs text-muted mt-0.5">{a.size_text}</p>}
                  {a.request && (
                    // br-02: who asked for it (block request).
                    <p className="text-xs text-[var(--info-text)] mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <span>From {a.request.line} · {a.request.requested_by_name}</span>
                      {a.request.needed_by === "asap" && (
                        <span className="px-1.5 py-px rounded text-[10px] font-bold tracking-wide bg-[var(--warn-bg)] text-[var(--warn-text)]">
                          ASAP
                        </span>
                      )}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canManage && (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={index === 0 || acting}
                        onClick={() => move(index, -1)}
                        aria-label={`Move ${a.label} up`}
                        className="w-9 h-9 flex items-center justify-center rounded text-muted hover:text-text hover:bg-[var(--ghost-bg)] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        <ChevronUp size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={index === assignments.length - 1 || acting}
                        onClick={() => move(index, 1)}
                        aria-label={`Move ${a.label} down`}
                        className="w-9 h-9 flex items-center justify-center rounded text-muted hover:text-text hover:bg-[var(--ghost-bg)] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        <ChevronDown size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(a)}
                        aria-label={`Edit ${a.label}`}
                        className="w-9 h-9 flex items-center justify-center rounded text-muted hover:text-text hover:bg-[var(--ghost-bg)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        <Pencil size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingId(a.id)}
                        aria-label={`Delete ${a.label}`}
                        className="w-9 h-9 flex items-center justify-center rounded text-muted hover:text-[var(--danger-bg)] hover:bg-[var(--ghost-bg)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <LineStatusPill status={a.status === "open" ? "not_started" : "in_progress"} />
                </div>
              </div>
            )}

            {isDeleting && (
              <div className="flex items-center gap-2 mb-2 text-sm bg-[var(--danger-bg)] text-[var(--danger-text)] rounded px-3 py-2">
                <span className="flex-1">Delete this assignment? This can&apos;t be undone.</span>
                <button
                  type="button"
                  onClick={() => {
                    onDelete(a.id);
                    setDeletingId(null);
                  }}
                  className="min-h-[36px] px-3 py-1 bg-[var(--danger-bg)] text-[var(--danger-text)] border border-current rounded text-xs font-semibold cursor-pointer hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setDeletingId(null)}
                  className="min-h-[36px] px-3 py-1 border border-current rounded text-xs font-semibold cursor-pointer hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  Cancel
                </button>
              </div>
            )}

            {isBusyByOther && (
              <p className="text-sm bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)] rounded px-3 py-2 mb-2">
                Running — {a.busy_by}
              </p>
            )}
            {isMine && (
              <p className="text-sm bg-[var(--info-bg)] text-[var(--info-text)] border border-[var(--info-border)] rounded px-3 py-2 mb-2">
                Running — you
              </p>
            )}

            <div className="flex flex-wrap gap-2 mt-1">
              {!isMine && (
                <button
                  type="button"
                  disabled={acting || isBusyByOther}
                  title={isBusyByOther ? `In use by ${a.busy_by}` : undefined}
                  onClick={() => onStart(a.id)}
                  className="min-h-[44px] px-4 py-2 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  Start
                </button>
              )}
              {isMine && (
                <>
                  {/* cc-tally-01: Tally (+1) and −1, the runner only. Own row, the biggest target on the card
                      (glove taps at the saw); never greyed out by `acting`. */}
                  <div className="w-full flex gap-2">
                    <button
                      type="button"
                      onClick={() => onTally(a.id, 1)}
                      aria-label={`Tally one block for ${a.label} (${runTally} so far)`}
                      className="flex-1 min-h-[56px] min-w-[56px] px-5 py-3 bg-[var(--primary-bg)] text-[var(--primary-text)] rounded-lg text-lg font-bold cursor-pointer hover:opacity-90 active:opacity-80 select-none touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      Tally · <span className="font-mono tabular-nums">{runTally}</span>
                    </button>
                    <button
                      type="button"
                      disabled={runTally === 0}
                      onClick={() => onTally(a.id, -1)}
                      aria-label={`Undo last tally for ${a.label}`}
                      className="min-h-[56px] min-w-[56px] px-4 py-2 bg-[var(--ghost-bg)] text-text border border-border rounded-lg text-base font-semibold font-mono tabular-nums cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-40 disabled:cursor-not-allowed select-none touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      −1
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => onStop(a.id, a.label)}
                    className="min-h-[44px] px-4 py-2 bg-[var(--ghost-bg)] text-text border border-border rounded text-sm font-semibold cursor-pointer hover:bg-[var(--border-light)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    Stop
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => onComplete(a.id, a.label)}
                    className="min-h-[44px] px-4 py-2 bg-[var(--success-bg)] text-[var(--success-text)] rounded text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    Complete
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
