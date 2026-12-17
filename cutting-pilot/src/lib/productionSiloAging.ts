// src/lib/productionSiloAging.ts
// rec-03: silo aging wording, shared by SiloGrid, SiloPickerModal and the production TV. The math is
// siloAge() in productionExpansionRecipe.ts; this only maps a silo row to it and to i18n keys.
// No React, no DOM. Callers translate (t() on the sheets, translate("en" | "es") on the TV).
import { siloAge, type SiloAge } from "@/lib/productionExpansionRecipe";
import { parseStoredUtc } from "@/lib/etDateTime";

export interface AgingSilo {
  state: string;
  fill_started_at: string | null;
  full_at: string | null;
  aging_min_rc_h: number | null;
  aging_min_v_h: number | null;
}

export interface SiloAgeNote {
  tone: "over" | "warn" | "wait" | "ready";
  key: string;
  h?: string; // bead age, hours to 1 dp
  at?: { dayKey: string; time: string }; // ET weekday (i18n key) + clock time
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Every time shown here is within 72 h of now, so a weekday is never ambiguous.
function etDayTime(ms: number): { dayKey: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit",
  }).formatToParts(ms);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    dayKey: `production.schedule.day.${DAYS.indexOf(get("weekday"))}`,
    time: `${get("hour")}:${get("minute")}\u00a0${get("dayPeriod")}`,
  };
}

export function ageOfSilo(s: AgingSilo, nowMs: number): SiloAge {
  return siloAge(
    {
      state: s.state,
      fill_started_ms: parseStoredUtc(s.fill_started_at),
      // Only a full / in-use silo has finished filling; minimums never start before that.
      full_ms: s.state === "full" || s.state === "in_use" ? parseStoredUtc(s.full_at) : null,
    },
    { rc: s.aging_min_rc_h, v: s.aging_min_v_h },
    nowMs
  );
}

// The 60 h / 72 h flag, or null.
export function limitNote(a: SiloAge): SiloAgeNote | null {
  if (a.level === "over") return { tone: "over", key: "production.silo.age.over", h: (a.oldest_h ?? 0).toFixed(1) };
  if (a.level === "warn" && a.over_at !== null) {
    return { tone: "warn", key: "production.silo.age.useBy", at: etDayTime(a.over_at) };
  }
  return null;
}

// RC / V minimums. Nothing for a minimum the recipe does not have.
export function readyNotes(a: SiloAge, nowMs: number): SiloAgeNote[] {
  const one = (at: number | null, kind: "rc" | "v"): SiloAgeNote[] =>
    at === null
      ? []
      : at > nowMs
        ? [{ tone: "wait", key: `production.silo.age.${kind}ReadyAt`, at: etDayTime(at) }]
        : [{ tone: "ready", key: `production.silo.age.${kind}Ready` }];
  return [...one(a.rc_ready_at, "rc"), ...one(a.v_ready_at, "v")];
}

// "rc" | "v" from a block type name: RC or V as its own run of letters, any case ("1.0RC-50",
// "2.5 V"). Anything else, or both, is null.
export function blockKind(blockType: string | null | undefined): "rc" | "v" | null {
  const words: string[] = (blockType ?? "").toLowerCase().match(/[a-z]+/g) ?? [];
  const rc = words.includes("rc");
  const v = words.includes("v");
  return rc === v ? null : rc ? "rc" : "v";
}

// Molding picker: what to warn about, or [] when the bead is ready. An RC or V sheet is judged on its
// own minimum; a type that is neither warns only while both minimums are still ahead. A minimum the
// recipe does not have never warns.
export function underMinimumNotes(a: SiloAge, kind: "rc" | "v" | null, nowMs: number): SiloAgeNote[] {
  const rcAhead = a.rc_ready_at !== null && a.rc_ready_at > nowMs;
  const vAhead = a.v_ready_at !== null && a.v_ready_at > nowMs;
  if (kind === "rc") return rcAhead ? [{ tone: "wait", key: "production.silo.age.underRc", at: etDayTime(a.rc_ready_at!) }] : [];
  if (kind === "v") return vAhead ? [{ tone: "wait", key: "production.silo.age.underV", at: etDayTime(a.v_ready_at!) }] : [];
  return rcAhead && vAhead ? [{ tone: "wait", key: "production.silo.age.confirmUnder" }, ...readyNotes(a, nowMs)] : [];
}

export function ageNoteText(n: SiloAgeNote, tr: (key: string) => string): string {
  return tr(n.key)
    .replace("{h}", n.h ?? "")
    .replace("{when}", n.at ? `${tr(n.at.dayKey)} ${n.at.time}` : "");
}
