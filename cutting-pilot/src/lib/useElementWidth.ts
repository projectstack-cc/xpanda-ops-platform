"use client";
// src/lib/useElementWidth.ts
// lgx-c-03 — the content-box width of one element, kept current with a ResizeObserver (the pattern in
// components/logistics/TrailerScrollBox.tsx). 0 until the first measure (server render, first paint),
// so callers pick a CSS-driven fallback for that case. Width-driven rather than viewport-driven
// because a docked side panel narrows a column without the window changing (Tailwind 3.4 here has
// no container-queries plugin).
import { useEffect, useRef, useState, type RefObject } from "react";

export function useElementWidth<T extends HTMLElement>(): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width - padX(el)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}

// Content box = border box minus horizontal padding and borders.
function padX(el: HTMLElement): number {
  const cs = getComputedStyle(el);
  return (
    (parseFloat(cs.paddingLeft) || 0) +
    (parseFloat(cs.paddingRight) || 0) +
    (parseFloat(cs.borderLeftWidth) || 0) +
    (parseFloat(cs.borderRightWidth) || 0)
  );
}
