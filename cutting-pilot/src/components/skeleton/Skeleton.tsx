// src/components/skeleton/Skeleton.tsx — skel-01
// The shared skeleton kit. Every skeleton screen wraps its blocks in <SkelRegion> (one status
// announcement, blocks hidden from assistive tech) and copies the real layout's shape, so nothing
// jumps when the data lands. The pulse lives on `.skel` in globals.css (reduced motion = static).
// Rules: first load only (`loading && !data`), never on a refresh, and an error always wins.
// Pair with useShowSkeleton() so a fast response never flashes one.
import type { CSSProperties, ReactNode } from "react";

type Size = number | string;

/** One pulsing block. Numbers are px. `style` overrides the fill (the dock tablet uses its own). */
export function SkelBar({ w = "100%", h = 12, className = "", style }: { w?: Size; h?: Size; className?: string; style?: CSSProperties }) {
  return <div className={`skel shrink-0 ${className}`} style={{ width: w, height: h, ...style }} />;
}

/** The wrapper every skeleton screen uses: role=status + an sr-only label; the blocks are aria-hidden. */
export function SkelRegion({
  label,
  children,
  className,
  rootClassName,
}: {
  label: string;
  children: ReactNode;
  /** On the (aria-hidden) block wrapper: the layout classes. */
  className?: string;
  /** On the status element itself, e.g. flex-1 to fill a column. */
  rootClassName?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} data-testid="skeleton" className={rootClassName}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className={className}>
        {children}
      </div>
    </div>
  );
}

/** A row of tiles the same size as MetricTile (label · value · optional caption). `className` = the grid. */
export function SkelTiles({ count, caption = true, className = "grid grid-cols-2 md:grid-cols-4 gap-3.5" }: { count: number; caption?: boolean; className?: string }) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="bg-surface border border-[var(--card-border)] rounded p-4">
          <div className="h-4 flex items-center">
            <SkelBar w="45%" h={10} />
          </div>
          <div className="mt-1 h-8 flex items-center">
            <SkelBar w={56} h={22} />
          </div>
          {caption && (
            <div className="mt-1 h-4 flex items-center">
              <SkelBar w="60%" h={10} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const CELL_W = ["72%", "56%", "84%", "44%", "64%", "50%", "78%"];

/**
 * A table: an optional header (real column names, or bars) plus `rows` rows of `rowH` px. md+ uses
 * `colWidths` (a CSS grid track each) or equal columns; below md each row is two stacked bars, the
 * shape of the boards' phone cards. `framed` = the boards' table card (rounded-xl, card border).
 */
export function SkelTable({
  rows = 8,
  cols,
  colWidths,
  headers,
  rowH = 52,
  mobileRowH,
  framed = true,
  headerClassName = "py-2.5",
  className = "",
}: {
  rows?: number;
  cols: number;
  colWidths?: string[];
  /** Real column titles for the header bar (it's chrome, not data). Omit for a bar per column. */
  headers?: string[];
  rowH?: number;
  /** Row height below md (defaults to rowH). */
  mobileRowH?: number;
  framed?: boolean;
  headerClassName?: string;
  className?: string;
}) {
  const template = colWidths?.join(" ") ?? `repeat(${cols}, minmax(0, 1fr))`;
  const frame = framed ? "overflow-hidden rounded-xl border border-[var(--card-border)] bg-surface shadow-xs" : "";
  return (
    <div className={`${frame} ${className}`}>
      <div
        className={`hidden md:grid gap-3 px-3 ${headerClassName} border-b border-[var(--line)] text-xs font-semibold text-muted ${headers ? "bg-[var(--ghost-bg)]" : ""}`}
        style={{ gridTemplateColumns: template }}
      >
        {Array.from({ length: cols }, (_, c) => (
          <div key={c} className="min-w-0 h-4 flex items-center truncate">
            {headers ? headers[c] ?? "" : <SkelBar w="50%" h={10} />}
          </div>
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="border-b border-[var(--line)] last:border-b-0 px-3 flex items-center">
          <div className="hidden md:grid w-full gap-3 items-center" style={{ gridTemplateColumns: template, height: rowH }}>
            {Array.from({ length: cols }, (_, c) => (
              <div key={c} className="min-w-0">
                <SkelBar w={CELL_W[(r + c * 2) % CELL_W.length]} h={c === 0 ? 14 : 12} />
              </div>
            ))}
          </div>
          <div className="md:hidden w-full flex flex-col justify-center gap-2" style={{ height: mobileRowH ?? rowH }}>
            <SkelBar w={CELL_W[r % CELL_W.length]} h={14} />
            <SkelBar w="45%" h={10} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A grid or stack of cards `h` px tall. `className` = the container (grid/flex classes). */
export function SkelCards({
  count,
  h,
  className = "flex flex-col gap-2",
  cardClassName = "rounded border border-[var(--card-border)] bg-surface",
}: {
  count: number;
  h: number;
  className?: string;
  cardClassName?: string;
}) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={`${cardClassName} p-3 flex flex-col gap-2 min-w-0`} style={{ height: h }}>
          <SkelBar w={CELL_W[i % CELL_W.length]} h={14} />
          <SkelBar w="50%" h={10} />
          <SkelBar w="35%" h={10} />
        </div>
      ))}
    </div>
  );
}

/** A day-group header line (title + count), the shape of DayGroupHeader. */
export function SkelDayHeader() {
  return (
    <div className="flex items-center justify-between gap-2 px-1 h-5">
      <SkelBar w={140} h={14} />
      <SkelBar w={56} h={10} />
    </div>
  );
}
