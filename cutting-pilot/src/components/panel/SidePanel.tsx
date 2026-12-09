"use client";
// src/components/panel/SidePanel.tsx
// lgx-c-01 — the side-panel container lifted out of the Job Board's OrderPanel (jbr-01), made generic so
// the Logistics shipment panel (lgx-c-02) is built from the same shell. Class strings are unchanged.
// lg and up it docks as a 440px column beside the list (no scrim — the list stays usable); below lg it
// covers the screen at z-[45], under Modal's z-50, so modals the caller mounts stack above. Closes only
// from its own ✕ (lg) / Back (phone) button. Modals belong to the caller, rendered as SIBLINGS of
// <SidePanel> (inside it they'd be trapped under its z-[45] on phones).
import type { ReactNode } from "react";
import { ChevronLeft, X } from "lucide-react";
import { focusRing } from "./parts";

export default function SidePanel({
  ariaLabel,
  backLabel,
  closeLabel,
  onClose,
  banner,
  heading,
  footer,
  children,
}: {
  /** The <aside>'s aria-label, e.g. "Order details". */
  ariaLabel: string;
  /** Phone top-bar text (the page it returns to); the Back button reads "Back to {backLabel}". */
  backLabel: string;
  /** The lg ✕ button's aria-label. */
  closeLabel: string;
  onClose: () => void;
  /** Between the top bar and the scroll body, e.g. <LeaveGuardBar>. */
  banner?: ReactNode;
  /** Left side of the heading row (the ✕ sits on the right on lg). */
  heading: ReactNode;
  /** Sticky footer contents; absent → no footer wrapper. */
  footer?: ReactNode;
  /** Scroll-body content under the heading row. */
  children?: ReactNode;
}) {
  return (
    <aside
      aria-label={ariaLabel}
      className="fixed inset-0 z-[45] flex flex-col bg-surface text-text lg:static lg:z-auto lg:w-[440px] lg:shrink-0 lg:border-l lg:border-[var(--line)] lg:[box-shadow:var(--shadow-md)]"
    >
      {/* Phone/tablet top bar */}
      <div className="lg:hidden shrink-0 flex items-center gap-1 px-2 min-h-[48px] border-b border-[var(--line)]">
        <button
          type="button"
          onClick={onClose}
          aria-label={`Back to ${backLabel}`}
          className={`inline-flex items-center justify-center w-11 h-11 rounded-lg text-text cursor-pointer ${focusRing}`}
        >
          <ChevronLeft size={22} aria-hidden="true" />
        </button>
        <span className="text-sm font-semibold">{backLabel}</span>
      </div>

      {banner}

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="flex items-start gap-2 px-5 pt-4 pb-2">
          <div className="flex-1 min-w-0">{heading}</div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className={`hidden lg:inline-flex shrink-0 items-center justify-center w-11 h-11 -mr-2 -mt-2 rounded-lg text-muted hover:text-text cursor-pointer ${focusRing}`}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {children}
      </div>

      {footer ? <div className="shrink-0 border-t border-[var(--line)] bg-surface px-5 py-3 space-y-2">{footer}</div> : null}
    </aside>
  );
}
