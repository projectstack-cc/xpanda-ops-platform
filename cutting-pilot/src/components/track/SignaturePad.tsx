"use client";
// src/components/track/SignaturePad.tsx — trk-02
// Pointer-events signature pad. Ink is kept as strokes in normalized (0–1) coordinates owned by the parent, so the
// pad re-draws at any size (rotation, resize) without losing ink, and the strokes survive the form being hidden
// (queued / error states). `signaturePng` renders them at legacy's 600×180 canvas size for the PDF stamp.
import { useEffect, useRef } from "react";

export type Stroke = [number, number][];
const RATIO = 180 / 600; // legacy canvas 600×180

function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], w: number, h: number, lineWidth: number) {
  ctx.clearRect(0, 0, w, h);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#111";
  for (const s of strokes) {
    if (s.length === 0) continue;
    ctx.beginPath();
    ctx.moveTo(s[0][0] * w, s[0][1] * h);
    if (s.length === 1) ctx.lineTo(s[0][0] * w + 0.5, s[0][1] * h + 0.5);
    for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0] * w, s[i][1] * h);
    ctx.stroke();
  }
}

/** PNG data URL of the strokes at 600×180 (legacy's canvas), transparent background. */
export function signaturePng(strokes: Stroke[]): string {
  const c = document.createElement("canvas");
  c.width = 600;
  c.height = 180;
  const ctx = c.getContext("2d");
  if (ctx) drawStrokes(ctx, strokes, 600, 180, 3);
  return c.toDataURL("image/png");
}

export default function SignaturePad({
  label,
  strokes,
  onChange,
  clearLabel,
  hint,
  testId,
}: {
  label: string;
  strokes: Stroke[];
  onChange: (s: Stroke[]) => void;
  clearLabel: string;
  hint: string;
  testId: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const redraw = () => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = c.width / dpr;
    const h = c.height / dpr;
    drawStrokes(ctx, live.current ? [...strokesRef.current, live.current] : strokesRef.current, w, h, 2.5);
  };

  // Size the canvas to its container (and on rotation / resize), then redraw from the strokes.
  useEffect(() => {
    const wrap = wrapRef.current;
    const c = canvasRef.current;
    if (!wrap || !c) return;
    const fit = () => {
      const w = Math.max(200, Math.round(wrap.clientWidth));
      const h = Math.round(w * RATIO) < 140 ? 140 : Math.round(w * RATIO);
      const dpr = window.devicePixelRatio || 1;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    window.addEventListener("orientationchange", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("orientationchange", fit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(redraw, [strokes]); // eslint-disable-line react-hooks/exhaustive-deps

  const point = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };

  return (
    <div>
      <div className="flex items-end justify-between gap-2 mb-1.5">
        <span className="text-base font-semibold">{label}</span>
        <button
          type="button"
          onClick={() => onChange([])}
          disabled={strokes.length === 0}
          className="min-h-[48px] px-4 rounded-lg border border-border text-base font-medium disabled:opacity-40"
        >
          {clearLabel}
        </button>
      </div>
      <div ref={wrapRef} className="relative rounded-xl border-2 border-dashed border-border bg-surface overflow-hidden">
        {strokes.length === 0 && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-base text-text-hint">{hint}</span>
        )}
        <canvas
          ref={canvasRef}
          data-testid={testId}
          aria-label={label}
          className="block touch-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            live.current = [point(e)];
            redraw();
          }}
          onPointerMove={(e) => {
            if (!live.current) return;
            live.current.push(point(e));
            redraw();
          }}
          onPointerUp={() => {
            if (!live.current) return;
            const s = live.current;
            live.current = null;
            onChange([...strokesRef.current, s]);
          }}
          onPointerCancel={() => {
            if (!live.current) return;
            const s = live.current;
            live.current = null;
            onChange([...strokesRef.current, s]);
          }}
        />
      </div>
    </div>
  );
}
