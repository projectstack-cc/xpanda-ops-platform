// src/lib/rowClick.ts
// lgx-c-04 — the mouse convenience on list rows (/v2/board, /v2/logistics): a click anywhere on the
// <li> opens the panel, duplicating the row's real open <button> (which keyboard and assistive-tech
// users use). It replaced a stretched ::after overlay on that button, which covered the cells and hid
// their `title` tooltips. A click on (or inside) a control is that control's, and a click that ends a
// drag-selection (copying an INV) doesn't open anything.
import type { MouseEvent } from "react";

const CONTROLS = "button, a, input, select, textarea, label, [role=menu], [role=menuitem]";

export function isRowOpenClick(e: MouseEvent<HTMLElement>): boolean {
  // React bubbles events out of portals: a click in a row action's portaled modal isn't a row click.
  if (!e.currentTarget.contains(e.target as Node)) return false;
  if ((e.target as HTMLElement).closest(CONTROLS)) return false;
  return !hasTextSelection();
}

/** A non-empty text selection on the page (the end of a drag-to-copy). */
export function hasTextSelection(): boolean {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  return !!sel && sel.toString().trim() !== "";
}

/** For the open button itself (its text is selectable): a mouse click that ends a drag-selection is
 *  a copy, not an open. Keyboard activation (detail 0) always opens. */
export function isOpenButtonClick(e: MouseEvent<HTMLElement>): boolean {
  return e.detail === 0 || !hasTextSelection();
}
