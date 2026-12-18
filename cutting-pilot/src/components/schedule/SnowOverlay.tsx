// src/components/schedule/SnowOverlay.tsx — sched-xmas-01 (TV only)
// Sparse, faint snowfall over the Schedule TV during the holiday window. Purely decorative:
// pointer-events none, aria-hidden. Every flake's position/size/timing is derived from its index
// (no Math.random → no hydration mismatch), and it falls via a transform-only keyframe
// (globals.css `xmas-snow`) so the TV's compositor does the work. Hidden under reduced motion.

const FLAKE_COUNT = 18;

// Small deterministic hash → [0, 1).
function seeded(i: number, salt: number): number {
  const x = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const FLAKES = Array.from({ length: FLAKE_COUNT }, (_, i) => {
  const duration = 18 + seeded(i, 2) * 12; // 18–30 s
  return {
    left: `${((i + seeded(i, 1)) / FLAKE_COUNT) * 100}%`,
    size: 6 + Math.round(seeded(i, 3) * 6), // 6–12 px
    opacity: 0.15 + seeded(i, 4) * 0.1, // 0.15–0.25
    duration: `${duration.toFixed(1)}s`,
    delay: `-${(seeded(i, 5) * duration).toFixed(1)}s`,
    glyph: i % 3 === 0 ? "❄" : "•",
  };
});

export default function SnowOverlay() {
  return (
    <div aria-hidden="true" className="absolute inset-0 z-20 pointer-events-none overflow-hidden">
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="xmas-flake absolute top-0 leading-none text-white"
          style={{
            left: f.left,
            fontSize: `${f.size}px`,
            opacity: f.opacity,
            animationDuration: f.duration,
            animationDelay: f.delay,
            textShadow: "0 0 2px rgba(0,0,0,0.6)",
          }}
        >
          {f.glyph}
        </span>
      ))}
    </div>
  );
}
