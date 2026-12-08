"use client";
// src/components/linked/LinkedListGroups.tsx
// jbr-04 — linked orders (jobs.trailer_group_id) inside a day *list* — the list counterpart of
// LinkedTableGroups.tsx (the <table> version, still used by /v2/logistics → ShipmentDashboard).
// Used by /v2/board (ProductionBoard), whose day tables became lists in jbr-04. Grouping reuses
// src/lib/linkedGroups.ts (groupRows), so members are pulled adjacent exactly as on the schedule
// board, Carrier View and the logistics table.
//   - Each grouped block is its own <ul role="list"> inside a full 2px brand border, under the same
//     "Linked · same trailer" header.
//   - Contiguous ungrouped rows are merged into ONE plain <ul>, never one per row: the rows use
//     `last:border-0`, so one-row lists would strip every row divider.
//     Plain lists carry a transparent 2px side border so their rows' columns (the board's print
//     buttons) line up exactly with the rows inside a linked block.
//   - No orphan chip, deliberately. Linked orders share a ship date (one trailer), so a lone member
//     in a day list only means search/a filter hid its partner — it renders as a plain row.
import { Fragment, type ReactNode } from "react";
import { Link2 } from "lucide-react";
import { byTrailerStop, groupRows, type GroupKeyed } from "@/lib/linkedGroups";

export default function LinkedListGroups<T extends GroupKeyed>({
  rows,
  keyOf,
  renderRow,
}: {
  /** One day's rows, already filtered/sorted by the caller. */
  rows: T[];
  keyOf: (row: T, index: number) => string;
  /** The row's <li>. */
  renderRow: (row: T) => ReactNode;
}) {
  const out: ReactNode[] = [];
  let plain: T[] = [];

  const flushPlain = () => {
    if (!plain.length) return;
    out.push(
      // Transparent 2px sides: plain rows line up with rows inside a linked block's 2px border.
      <ul role="list" key={`plain-${keyOf(plain[0], 0)}`} className="border-x-2 border-x-transparent">
        {plain.map((row, i) => (
          <Fragment key={keyOf(row, i)}>{renderRow(row)}</Fragment>
        ))}
      </ul>
    );
    plain = [];
  };

  // stops-03: members of a linked block list in stop order (unset last).
  for (const block of groupRows(rows, byTrailerStop)) {
    if (!block.grouped) {
      plain.push(...block.rows);
      continue;
    }
    flushPlain();
    out.push(
      <div key={`group-${block.rows[0].trailer_group_id}`} className="border-2 border-[var(--brand)]">
        <div className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-xs font-semibold text-[var(--brand)]">
          <Link2 size={14} aria-hidden="true" />
          Linked · same trailer
        </div>
        <ul role="list">
          {block.rows.map((row, i) => (
            <Fragment key={keyOf(row, i)}>{renderRow(row)}</Fragment>
          ))}
        </ul>
      </div>
    );
  }
  flushPlain();

  return <>{out}</>;
}
