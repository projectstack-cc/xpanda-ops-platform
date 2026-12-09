"use client";
// src/components/changeAlerts/ChangesSection.tsx
// chg-02: the order panel's "Changes" section — a team's open change warnings for one job with a
// "Details" before → after table each, Acknowledge (POST /v2/api/change-alerts/ack, one kind), and
// "Show acknowledged" (last 20, history=1). Reads GET /v2/api/change-alerts/:jobId?team=…; re-reads
// whenever `openKey` changes (the board's polled list for this job), after an ack and on the history
// toggle. Reused by chg-03 (logistics: team=logistics, both kinds).
// chg-03: `groups` — one acknowledge button per kind (logistics: "BOL changes" → Reprinted & verified,
// "Line changes" → Acknowledge line changes), each listing only its kind and clearing only it. Without
// `groups` the single ackKind / canAck / ackLabel group renders exactly as chg-02 (Job Board).
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { Section, focusRing, linkBtn, primaryBtn } from "@/components/panel/parts";
import { formatLoadTime } from "@/lib/loadTimes";
import {
  relativeTime,
  type AckedAlert,
  type AlertDetail,
  type AlertKind,
  type ChangeTeam,
  type DetailedAlert,
} from "@/lib/changeAlerts/types";

const FIELD_LABEL: Record<string, string> = {
  quantity: "Qty",
  dimensions: "Dims",
  density: "Density",
  description: "Description",
  part_number: "Part #",
};
const SHIP_LABEL: Record<string, string> = {
  ship_to_company: "Company",
  ship_to_attention: "Attention",
  ship_to_street: "Street",
  ship_to_street2: "Street 2",
  ship_to_city: "City",
  ship_to_state: "State",
  ship_to_zip: "ZIP",
};
const show = (v: unknown) => (v === "" || v == null ? "—" : String(v));
const loadLabel = (n: number | null) => (n ? `L${String(n).padStart(2, "0")}` : "Order");
// chg-03 load-times detail: { date, minutes } → "Fri 12/11 10:00AM" (or the bare date).
const slot = (v: unknown) => {
  const o = (v ?? {}) as { date?: string | null; minutes?: number | null };
  return show(formatLoadTime(o.date ?? null, o.minutes ?? null) || o.date);
};

type DiffRow = { line: string; field: string; from?: string; to?: string; mark?: "+" | "−" };

function diffRows(a: DetailedAlert): DiffRow[] {
  const detail = a.detail;
  if (!detail) return [];
  const rows: DiffRow[] = [];
  if ("lines" in detail && detail.lines) {
    for (const c of detail.lines.changed ?? []) {
      for (const [f, [from, to]] of Object.entries(c.fields)) {
        rows.push({ line: c.label || "—", field: FIELD_LABEL[f] ?? f, from: show(from), to: show(to) });
      }
    }
    for (const a of detail.lines.added ?? []) rows.push({ line: a.label || "—", field: `Qty ${a.quantity}`, mark: "+" });
    for (const r of detail.lines.removed ?? []) rows.push({ line: r.label || "—", field: `Qty ${r.quantity}`, mark: "−" });
  } else if ("shipping" in detail && detail.shipping) {
    const s = detail.shipping;
    if (s.carrier) rows.push({ line: "Order", field: "Carrier", from: show(s.carrier[0]), to: show(s.carrier[1]) });
    if (s.address) {
      for (const k of Object.keys(s.address.to)) {
        rows.push({ line: "Ship-to", field: SHIP_LABEL[k] ?? k, from: show(s.address.from[k]), to: show(s.address.to[k]) });
      }
    }
    if (s.load_count) rows.push({ line: "Order", field: "Loads", from: show(s.load_count[0]), to: show(s.load_count[1]) });
  } else if ("carrier" in detail && Array.isArray(detail.carrier)) {
    // chg-03 load_carrier_edit
    rows.push({ line: loadLabel(a.load_number), field: "Carrier", from: show(detail.carrier[0]), to: show(detail.carrier[1]) });
  } else if (a.source === "load_time_edit" || a.source === "load_shipday_edit") {
    const d = detail as { from?: unknown; to?: unknown };
    rows.push({ line: loadLabel(a.load_number), field: "Ship day / time", from: slot(d.from), to: slot(d.to) });
  } else if (a.source === "board_ship_date") {
    const d = detail as { from?: string; to?: string };
    rows.push({ line: "Order", field: "Ship date", from: show(d.from), to: show(d.to) });
  } else if ("from" in detail || "to" in detail) {
    const d = detail as { bol_number?: string | null; from?: string; to?: string };
    rows.push({ line: d.bol_number ? `BOL ${d.bol_number}` : "BOL", field: "Value", from: show(d.from), to: show(d.to) });
  }
  return rows;
}

function DetailTable({ alert }: { alert: DetailedAlert }) {
  const rows = diffRows(alert);
  if (!rows.length) return <p className="text-xs text-muted">No details recorded.</p>;
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-left text-muted">
          <th scope="col" className="py-1 pr-2 font-semibold">Line</th>
          <th scope="col" className="py-1 pr-2 font-semibold">Field</th>
          <th scope="col" className="py-1 font-semibold">Before → after</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-t border-[var(--line)] align-top">
            <td className={`py-1 pr-2 break-words ${r.mark === "−" ? "line-through text-muted" : ""}`}>
              {r.mark && <span className="font-bold not-italic mr-1" aria-label={r.mark === "+" ? "Added" : "Removed"}>{r.mark}</span>}
              {r.line}
            </td>
            <td className={`py-1 pr-2 ${r.mark === "−" ? "line-through text-muted" : ""}`}>{r.field}</td>
            <td className="py-1">
              {r.mark === "+" ? "Added" : r.mark === "−" ? "Removed" : (
                <>
                  <span className="text-muted">{r.from}</span> → <span className="font-semibold">{r.to}</span>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AlertItem({ a, acked }: { a: DetailedAlert | AckedAlert; acked?: boolean }) {
  const [open, setOpen] = useState(false);
  const who = a.created_by_name || (a.source.endsWith("_sync") ? "Schedule sheet" : null);
  return (
    <li className={`rounded-lg border border-[var(--line)] p-3 space-y-1 ${acked ? "opacity-70" : ""}`}>
      <p className="text-sm font-semibold text-text break-words">{a.summary}</p>
      <p className="text-xs text-muted">
        {[who, relativeTime(a.created_at)].filter(Boolean).join(" · ")}
        {acked && "acknowledged_at" in a && (
          <>
            <br />
            Acknowledged by {a.acknowledged_by_name || "someone"}, {relativeTime(a.acknowledged_at)}
          </>
        )}
      </p>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex items-center gap-1 min-h-[32px] text-xs font-semibold text-[var(--link)] cursor-pointer rounded ${focusRing}`}
      >
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        Details
      </button>
      {open && <DetailTable alert={a} />}
    </li>
  );
}

/** chg-03: one acknowledge group — its kind's alerts and a button that clears only that kind. */
export interface AckGroup {
  kind: AlertKind;
  /** Sub-heading above the group's list ("BOL changes"); omitted = no heading (single group). */
  heading?: string;
  label: string;
  canAck: boolean;
  noPermissionNote: string;
}

export default function ChangesSection({
  jobId,
  team,
  ackKind,
  hasOpen,
  openKey,
  canAck,
  ackLabel = "Acknowledge: I've seen these changes",
  noPermissionNote = "Ask a Job Board editor to acknowledge.",
  onAcked,
  scrollRequest = 0,
  onScrolled,
  groups,
}: {
  jobId: string;
  team: ChangeTeam;
  /** The kind this section's button acknowledges (production: "lines"). */
  ackKind: AlertKind;
  /** The board's polled list has open alerts for this job. */
  hasOpen: boolean;
  /** Changes whenever that list's entry for this job changes → re-read. */
  openKey: string;
  canAck: boolean;
  ackLabel?: string;
  noPermissionNote?: string;
  /** After a successful ack: refresh the board's list (banner + row markers). */
  onAcked: () => void;
  /** > 0 and changed → scroll this section into view once it has rendered (banner click). */
  scrollRequest?: number;
  /** Called once the scroll for `scrollRequest` ran (the caller stops re-requesting it). */
  onScrolled?: () => void;
  /** chg-03: several ack groups (logistics). Overrides ackKind / canAck / ackLabel / noPermissionNote. */
  groups?: AckGroup[];
}) {
  const [open, setOpen] = useState<DetailedAlert[] | null>(null);
  const [history, setHistory] = useState<AckedAlert[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [ackedHere, setAckedHere] = useState(false);
  const [busy, setBusy] = useState<AlertKind | null>(null);
  const [ackError, setAckError] = useState<{ kind: AlertKind; message: string } | null>(null);
  const [reload, setReload] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef(0);
  const followStopRef = useRef<() => void>(() => {});
  useEffect(() => () => followStopRef.current(), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/v2/api/change-alerts/${encodeURIComponent(jobId)}?team=${team}`, { cache: "no-store" });
        const json = await res.json();
        if (cancelled || !res.ok || !json.ok) return;
        setOpen([...(json.lines ?? []), ...(json.bol ?? [])]);
      } catch {
        // keep what we showed
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jobId, team, openKey, reload]);

  useEffect(() => {
    if (!showHistory) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/v2/api/change-alerts/${encodeURIComponent(jobId)}?team=${team}&history=1`, { cache: "no-store" });
        const json = await res.json();
        if (!cancelled && res.ok && json.ok) setHistory(json.history ?? []);
      } catch {
        // keep what we showed
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jobId, team, showHistory, reload]);

  const openItems = open ?? [];
  const visible = hasOpen || openItems.length > 0 || showHistory || ackedHere;

  // Banner click → bring Changes into view. Like lgx-c-04's "Time changed": re-align while the body
  // grows for up to 2 s, stop on the user's own wheel / touch / key scroll.
  useEffect(() => {
    if (!scrollRequest || scrollRequest === scrolledFor.current || !visible || open === null) return;
    const el = ref.current;
    if (!el) return;
    scrolledFor.current = scrollRequest;
    onScrolled?.();
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    const scroller = el.closest(".overflow-y-auto");
    if (!scroller) return;
    let lastHeight = scroller.scrollHeight;
    let frame = 0;
    const until = performance.now() + 2000;
    const stop = () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("wheel", stop);
      scroller.removeEventListener("touchstart", stop);
      scroller.removeEventListener("keydown", stop);
    };
    const tick = () => {
      if (performance.now() > until) return stop();
      if (scroller.scrollHeight !== lastHeight) {
        lastHeight = scroller.scrollHeight;
        el.scrollIntoView({ block: "start" });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    scroller.addEventListener("wheel", stop, { passive: true });
    scroller.addEventListener("touchstart", stop, { passive: true });
    scroller.addEventListener("keydown", stop);
    followStopRef.current = stop;
    // Not a cleanup: the caller clears scrollRequest right after onScrolled, which must not end the follow.
  }, [scrollRequest, visible, open]);

  if (!visible) return null;

  async function acknowledge(kind: AlertKind) {
    setBusy(kind);
    setAckError(null);
    try {
      const res = await fetch("/v2/api/change-alerts/ack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId, team, kind }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setAckError({ kind, message: json.error || "Couldn't acknowledge the changes." });
        return;
      }
      setAckedHere(true);
      setReload((n) => n + 1);
      onAcked();
    } catch {
      setAckError({ kind, message: "Network error — couldn't acknowledge the changes." });
    } finally {
      setBusy(null);
    }
  }

  const ackGroups: AckGroup[] = groups ?? [{ kind: ackKind, label: ackLabel, canAck, noPermissionNote }];
  const ackButton = (g: AckGroup) =>
    g.canAck ? (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => void acknowledge(g.kind)}
          disabled={busy !== null}
          className={`${primaryBtn} w-full disabled:opacity-60 disabled:cursor-wait`}
        >
          {busy === g.kind ? (groups ? "Saving…" : "Acknowledging…") : g.label}
        </button>
        {ackError?.kind === g.kind && (
          <p role="alert" className="text-sm text-[var(--warn-text)]">
            {ackError.message}
          </p>
        )}
      </div>
    ) : (
      <p className="text-xs text-muted">{g.noPermissionNote}</p>
    );
  return (
    <div ref={ref} data-changes-section="" className="scroll-mt-2">
      <Section title="Changes">
        {openItems.length > 0 ? (
          <>
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--warn-text)] bg-[var(--warn-bg)] border border-[var(--warn-border)] rounded-lg px-3 py-2">
              <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
              {openItems.length === 1 ? "1 change since it was last checked" : `${openItems.length} changes since it was last checked`}
            </div>
            {groups ? (
              // chg-03: one block per kind with open alerts, each with its own button.
              ackGroups.map((g) => {
                const items = openItems.filter((a) => a.kind === g.kind);
                if (!items.length) return null;
                return (
                  <div key={g.kind} data-change-group={g.kind} className="space-y-2">
                    {g.heading && <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{g.heading}</h4>}
                    <ul className="space-y-2">
                      {items.map((a) => (
                        <AlertItem key={a.id} a={a} />
                      ))}
                    </ul>
                    {ackButton(g)}
                  </div>
                );
              })
            ) : (
              <>
                <ul className="space-y-2">
                  {openItems.map((a) => (
                    <AlertItem key={a.id} a={a} />
                  ))}
                </ul>
                {openItems.some((a) => a.kind === ackKind) && ackButton(ackGroups[0])}
              </>
            )}
          </>
        ) : (
          <p className="text-sm text-muted">{open === null ? "Loading changes…" : "No open changes."}</p>
        )}
        <button type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} className={`${linkBtn} -ml-2`}>
          {showHistory ? "Hide acknowledged" : "Show acknowledged"}
        </button>
        {showHistory && (
          <ul className="space-y-2">
            {history === null ? (
              <li className="text-xs text-muted">Loading…</li>
            ) : history.length === 0 ? (
              <li className="text-xs text-muted">Nothing acknowledged yet.</li>
            ) : (
              history.map((a) => <AlertItem key={a.id} a={a} acked />)
            )}
          </ul>
        )}
      </Section>
    </div>
  );
}
