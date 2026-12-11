"use client";
// src/components/board/OrderLinksSection.tsx
// jb-06 — trailer group link/unlink for the v2 edit modal: immediate-save actions through the
// legacy partial PUT /api/jobs ({ id, trailer_group_id }). (Link Combo was removed in combo-01.)
// Every trailer-group rule (same ship_date, merging, "never leave a group of one", the 4-stop cap)
// stays server-side in routes/jobs.js — this component only mirrors legacy's candidate filter and
// shows the server's error strings verbatim. Never touches the edit modal's dirty state.
// lgx-link-02 — candidates come from GET /v2/api/board/link-candidates (lgx-link-01), fetched when the
// picker opens, instead of the board rows held in memory: /v2/logistics's week and status filters
// would hide valid candidates, the in-memory rows could undercount a group, and the Orders desk had
// none at all. The component also mounts in the /v2/logistics shipment panel.
import { useEffect, useRef, useState } from "react";
import { Truck } from "lucide-react";
import SearchPickerModal, { type SearchPickerItem } from "@/components/SearchPickerModal";
// jb-16: most stops per trailer group. The server is authoritative (409 group_full); this only
// decides what the UI offers.
import { MAX_TRAILER_GROUP_JOBS, stopLabel, isStopLocked } from "@/lib/trailerStops";
import type { LinkCandidate } from "@/lib/board/linkCandidates";

interface GroupMember {
  id: string;
  customer: string | null;
  invoice_number: string | null;
  // stops-01: GET /api/jobs/:id/group returns these, in stop order (unset last).
  trailer_stop: number | null;
  status: string | null;
  archived_at: string | null;
}

interface OrderLinksSectionProps {
  jobId: string;
  trailerGroupId: string | null;
  canEdit: boolean;
  onChanged: () => void;
}

const ghostBtn =
  "min-h-[44px] px-4 rounded-md border border-[var(--input-border)] text-text text-sm font-semibold cursor-pointer hover:bg-[var(--ghost-bg)] disabled:opacity-50 disabled:cursor-not-allowed";

export default function OrderLinksSection({
  jobId, trailerGroupId, canEdit, onChanged,
}: OrderLinksSectionProps) {
  // ── Trailer group ─────────────────────────────────────────────
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [groupBusy, setGroupBusy] = useState<"link" | "unlink" | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);
  // jb-16: adding a stop leaves trailerGroupId unchanged, so it needs its own members re-read.
  const [membersVersion, setMembersVersion] = useState(0);

  useEffect(() => {
    if (!trailerGroupId) {
      setMembers([]);
      return;
    }
    let cancelled = false;
    setMembersLoading(true);
    fetch(`/api/jobs/${encodeURIComponent(jobId)}/group`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        setMembers(ok && d?.ok && Array.isArray(d.members) ? d.members : []);
      })
      .catch(() => { if (!cancelled) setMembers([]); })
      .finally(() => { if (!cancelled) setMembersLoading(false); });
    return () => { cancelled = true; };
  }, [jobId, trailerGroupId, membersVersion]);

  // Members are known only once loaded; while loading (or after a failed load) groupSize stays
  // unknown and "Add Another Stop" hides — a guess is worse than a short wait.
  const membersKnown = !membersLoading && members.length > 0;
  const groupSize = membersKnown ? members.length : 0;
  const groupFull = groupSize >= MAX_TRAILER_GROUP_JOBS;

  // lgx-link-02: the picker's list, fetched each time it opens (link-candidates applies legacy's
  // filter server-side: same ship_date, not archived, and unlinked — or, when this job is unlinked
  // too, in a group with room). Stale responses are dropped by the sequence check.
  const [candidates, setCandidates] = useState<SearchPickerItem[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [candidatesError, setCandidatesError] = useState<string | null>(null);
  const candidatesSeq = useRef(0);

  useEffect(() => {
    if (!groupPickerOpen) return;
    const seq = ++candidatesSeq.current;
    setCandidates([]);
    setCandidatesError(null);
    setCandidatesLoading(true);
    fetch(`/v2/api/board/link-candidates?job_id=${encodeURIComponent(jobId)}`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (seq !== candidatesSeq.current) return;
        if (!ok || !d?.ok || !Array.isArray(d.candidates)) {
          setCandidatesError(d?.error || "Couldn't load orders to link.");
          return;
        }
        setCandidates(
          (d.candidates as LinkCandidate[]).map((j) => ({
            id: j.id,
            primary: j.customer || "Untitled",
            secondary: `${j.invoice_number || "—"} · ${j.ship_date || "—"}${
              j.trailer_group_id ? ` · in group (${j.group_size})` : ""
            }`,
          })),
        );
      })
      .catch(() => {
        if (seq === candidatesSeq.current) setCandidatesError("Network error — couldn't reach the server.");
      })
      .finally(() => {
        if (seq === candidatesSeq.current) setCandidatesLoading(false);
      });
  }, [groupPickerOpen, jobId]);

  // Closing (or unmounting) invalidates any request still in flight.
  useEffect(() => {
    if (!groupPickerOpen) candidatesSeq.current++;
  }, [groupPickerOpen]);

  async function putJob(payload: Record<string, unknown>, fallbackError: string): Promise<string | null> {
    try {
      const res = await fetch("/api/jobs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: jobId, ...payload }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) return data?.error || fallbackError;
      return null;
    } catch {
      return "Network error — couldn't reach the server.";
    }
  }

  async function handleLinkGroup(targetJobId: string) {
    setGroupPickerOpen(false);
    setGroupBusy("link");
    setGroupError(null);
    const err = await putJob({ trailer_group_id: targetJobId }, "Couldn't link this order.");
    setGroupBusy(null);
    if (err) { setGroupError(err); return; }
    setMembersVersion((v) => v + 1);
    onChanged();
  }

  async function handleUnlinkGroup() {
    setGroupBusy("unlink");
    setGroupError(null);
    const err = await putJob({ trailer_group_id: null }, "Couldn't unlink this order.");
    setGroupBusy(null);
    if (err) { setGroupError(err); return; }
    onChanged();
  }

  // ── Stops (stops-01) ──────────────────────────────────────────
  // Draft stop per member, reset from the server's members on every (re)load. Unset = null (no
  // auto-fill). The whole group is saved in one PUT so a 1↔2 swap never passes a duplicate.
  const [stopDraft, setStopDraft] = useState<Record<string, number | null>>({});
  const [stopsBusy, setStopsBusy] = useState(false);
  const [stopsError, setStopsError] = useState<string | null>(null);

  useEffect(() => {
    setStopDraft(Object.fromEntries(members.map((m) => [m.id, m.trailer_stop ?? null])));
    setStopsError(null);
  }, [members]);

  const stopsDirty = members.some((m) => (stopDraft[m.id] ?? null) !== (m.trailer_stop ?? null));
  const stopCounts = new Map<number, number>();
  for (const m of members) {
    const v = stopDraft[m.id] ?? null;
    if (v != null) stopCounts.set(v, (stopCounts.get(v) ?? 0) + 1);
  }
  const clashes = (id: string) => {
    const v = stopDraft[id] ?? null;
    return v != null && (stopCounts.get(v) ?? 0) > 1;
  };
  const hasClash = members.some((m) => clashes(m.id));
  // Options run 1..N; a saved stop above N (left behind by an unlink) stays visible so it can be changed.
  const stopOptionCount = Math.max(members.length, ...members.map((m) => m.trailer_stop ?? 0));

  async function saveStops() {
    if (!trailerGroupId) return;
    setStopsBusy(true);
    setStopsError(null);
    try {
      const res = await fetch("/v2/api/board/trailer-stops", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          group_id: trailerGroupId,
          stops: Object.fromEntries(members.map((m) => [m.id, stopDraft[m.id] ?? null])),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setStopsError(data?.error || "Couldn't save the stops.");
        return;
      }
      setMembersVersion((v) => v + 1);
      onChanged();
    } catch {
      setStopsError("Network error — couldn't reach the server.");
    } finally {
      setStopsBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-text">Trailer group</h2>

      {/* Trailer group */}
      <div className="space-y-2">
        {trailerGroupId ? (
          <div className="space-y-2">
          {membersLoading && <span className="text-xs text-muted">Loading group…</span>}
          {!membersLoading && members.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-muted">Stops</div>
              <ul className="space-y-1.5">
                {members.map((m) => {
                  const locked = !canEdit || isStopLocked(m);
                  const lockedWhy = !canEdit
                    ? "You can view stops but not change them."
                    : "This order is shipped or archived, so its stop can't change.";
                  const value = stopDraft[m.id] ?? null;
                  const isSelf = m.id === jobId;
                  return (
                    <li key={m.id} className="flex items-center gap-2 min-w-0">
                      <Truck size={14} aria-hidden="true" className="shrink-0 text-muted" />
                      <span className="font-mono tabular-nums text-sm text-text shrink-0">
                        {m.invoice_number || "—"}
                      </span>
                      <span className="text-xs text-muted truncate min-w-0 flex-1" title={m.customer || ""}>
                        {isSelf ? "This order" : (m.customer || "Untitled")}
                      </span>
                      {locked ? (
                        <span className="min-h-[44px] inline-flex items-center px-2 text-sm text-text shrink-0" title={lockedWhy}>
                          {value != null ? stopLabel(value) : "—"}
                        </span>
                      ) : (
                        <select
                          aria-label={`Stop for ${m.invoice_number || m.customer || "order"}`}
                          value={value == null ? "" : String(value)}
                          onChange={(e) => {
                            const v = e.target.value ? Number(e.target.value) : null;
                            setStopDraft((d) => ({ ...d, [m.id]: v }));
                          }}
                          disabled={stopsBusy}
                          className={`min-h-[44px] shrink-0 rounded-md border bg-[var(--input-bg)] text-text text-sm px-2 ${
                            clashes(m.id) ? "border-2 border-[var(--danger-ink)]" : "border-[var(--input-border)]"
                          }`}
                        >
                          <option value="">—</option>
                          {Array.from({ length: stopOptionCount }, (_, i) => i + 1)
                            .filter((n) => n <= members.length || n === m.trailer_stop)
                            .map((n) => (
                              <option key={n} value={String(n)}>{stopLabel(n)}</option>
                            ))}
                        </select>
                      )}
                    </li>
                  );
                })}
              </ul>
              {hasClash && <p className="text-sm text-[var(--danger-ink)]">Two orders can&apos;t be the same stop.</p>}
              {stopsError && <p className="text-sm text-[var(--warn-text)]">{stopsError}</p>}
              {canEdit && (
                <button
                  type="button"
                  onClick={saveStops}
                  disabled={!stopsDirty || hasClash || stopsBusy}
                  className="min-h-[44px] px-4 rounded-md bg-[var(--brand)] text-white text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {stopsBusy ? "Saving…" : "Save stops"}
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && membersKnown && !groupFull && (
              <button type="button" onClick={() => { setGroupError(null); setGroupPickerOpen(true); }} disabled={!!groupBusy} className={ghostBtn}>
                {groupBusy === "link" ? "Linking…" : "Add Another Stop"}
              </button>
            )}
            {canEdit && (
              <button type="button" onClick={handleUnlinkGroup} disabled={!!groupBusy} className={ghostBtn}>
                {groupBusy === "unlink" ? "Unlinking…" : "Unlink from Trailer Group"}
              </button>
            )}
            {groupFull && (
              <span className="text-xs text-muted">
                {MAX_TRAILER_GROUP_JOBS} of {MAX_TRAILER_GROUP_JOBS} stops — max reached
              </span>
            )}
          </div>
          </div>
        ) : canEdit ? (
          <button type="button" onClick={() => { setGroupError(null); setGroupPickerOpen(true); }} disabled={!!groupBusy} className={ghostBtn}>
            {groupBusy ? "Linking…" : "Link to Another Job"}
          </button>
        ) : (
          <p className="text-xs text-muted">Not linked</p>
        )}
        {groupError && <p className="text-sm text-[var(--warn-text)]">{groupError}</p>}
      </div>

      <SearchPickerModal
        isOpen={groupPickerOpen}
        onClose={() => setGroupPickerOpen(false)}
        title={trailerGroupId ? "Add another stop" : "Link to another job"}
        items={candidates}
        loading={candidatesLoading}
        error={candidatesError}
        onPick={handleLinkGroup}
        emptyText="No other open orders ship the same day."
        searchPlaceholder="Search customer or invoice…"
      />
    </section>
  );
}
