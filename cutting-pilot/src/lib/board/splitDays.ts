// src/lib/board/splitDays.ts
// ship-days-01: Classic's split badge (buildSplitBadgeHtml) carried over — "Thu 11/5: 01, 02 · Fri 11/6: 03".
// Null unless the loads land on more than one distinct day. jbr-01: moved out of ProductionBoard.tsx
// so the board row and the order panel share it.

export function splitDaysLabel(job: { load_days?: { load_number: number; day: string }[] }): string | null {
  const byDay = new Map<string, number[]>();
  for (const ld of job.load_days ?? []) {
    if (!ld.day) continue;
    byDay.set(ld.day, [...(byDay.get(ld.day) ?? []), ld.load_number]);
  }
  if (byDay.size < 2) return null;
  return Array.from(byDay.keys())
    .sort()
    .map((day) => {
      const [y, m, d] = day.split("-").map(Number);
      const dow = new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short" });
      const nums = byDay.get(day)!.sort((a, b) => a - b).map((n) => String(n).padStart(2, "0"));
      return `${dow} ${m}/${d}: ${nums.join(", ")}`;
    })
    .join(" · ");
}
