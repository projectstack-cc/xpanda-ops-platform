"use client";
// src/components/panel/parts.tsx
// lgx-c-01 — building blocks shared by the side panels (Job Board OrderPanel; the shipment panel next),
// moved unchanged out of components/board/OrderPanel.tsx: section/field wrappers, the autosize textarea,
// the loading skeletons and the panel's class constants.
import { useLayoutEffect, useRef, type ReactNode } from "react";

export const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";
// Form classes copied from OrderEditModal (not imported across); 48px on phones.
export const inputClass =
  "w-full min-h-[48px] lg:min-h-[44px] rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] text-text text-sm px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";
export const labelClass = "block text-xs font-semibold text-muted mb-1";
// A document tile sits in the wrap row while collapsed and takes the full row once its viewer opens.
export const docTile =
  "min-w-0 rounded-md border border-[var(--card-border)] px-3 has-[[aria-expanded=true]]:basis-full has-[[aria-expanded=true]]:pb-3";
export const docBtn =
  "inline-flex items-center gap-1.5 min-h-[46px] px-3 rounded-md border border-[var(--card-border)] text-sm font-semibold text-[var(--link)] cursor-pointer hover:bg-[var(--ghost-bg)] " +
  focusRing;
export const footerBtn =
  "flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] lg:min-h-[44px] px-4 rounded-md text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed " +
  focusRing;
export const formBtn =
  "inline-flex items-center justify-center min-h-[48px] lg:min-h-[44px] px-4 rounded-md text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed " +
  focusRing;
export const primaryBtn = `${formBtn} bg-[var(--primary-bg)] text-[var(--primary-text)] hover:opacity-90`;
export const ghostBtn = `${formBtn} border border-[var(--input-border)] text-text hover:bg-[var(--ghost-bg)]`;
export const linkBtn = `inline-flex items-center min-h-[44px] px-2 text-sm font-semibold text-[var(--link)] cursor-pointer hover:underline ${focusRing}`;

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-[var(--line)] p-5 space-y-3">
      <div className="flex min-h-[24px] items-center justify-between gap-2 -my-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function FormField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
    </div>
  );
}

// Grows with its content (3 rows minimum); manual resize still works.
export function AutoTextarea({
  id,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      id={id}
      rows={3}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputClass} resize-y overflow-hidden`}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-text break-words">{children}</dd>
    </>
  );
}

// skel-01: the shared `.skel` pulse (globals.css), same as every skeleton screen.
const bar = "skel";

export function HeadingSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      <div className={`${bar} h-3 w-48`} />
      <div className={`${bar} h-5 w-64 max-w-full`} />
    </div>
  );
}

export function BodySkeleton({ loadingLabel = "Loading order…" }: { loadingLabel?: string }) {
  return (
    <div role="status">
      <span className="sr-only">{loadingLabel}</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="border-t border-[var(--line)] p-5 space-y-3" aria-hidden="true">
          <div className={`${bar} h-3 w-28`} />
          <div className={`${bar} h-4 w-full`} />
          <div className={`${bar} h-4 w-2/3`} />
        </div>
      ))}
    </div>
  );
}
