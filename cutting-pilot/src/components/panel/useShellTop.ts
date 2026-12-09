"use client";
// src/components/panel/useShellTop.ts
// lgx-c-01 — lifted out of ProductionBoard (jbr-01). On lg+ a board with a docked side panel is an app
// shell (list + panel scroll on their own). Anything the layout renders above it in flow (the
// "Testing as …" strip) is subtracted, so the panel footer stays on screen: the root measures its own
// top on mount and on resize and exposes it as --shell-top, for a wrapper class like
// lg:h-[calc(100dvh-var(--shell-top,0px))].
import { useEffect, useRef, type RefObject } from "react";

export function useShellTop(): RefObject<HTMLDivElement> {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const top = Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY));
      el.style.setProperty("--shell-top", `${top}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return rootRef;
}
