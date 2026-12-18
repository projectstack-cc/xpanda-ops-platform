// src/components/schedule/holiday.ts — sched-xmas-01
// Date-gated holiday theme for the Schedule TV. Active Dec 18 – Jan 2 off the window's first date
// (server ET), so it switches itself off with no follow-up push. TV only; the desk never imports this.

/** Kill switches, same idea as flags.ts. */
export const HOLIDAY_THEME_ENABLED = true;
export const HOLIDAY_SNOW_ENABLED = true;

export interface HolidayDay {
  en: string;
  es: string;
  closed: boolean;
}

/** Keyed "M-D". Steve: flip `closed` here if the plant schedule changes. */
export const HOLIDAY_DAYS: Record<string, HolidayDay> = {
  "12-24": { en: "Christmas Eve", es: "Nochebuena", closed: true },
  "12-25": { en: "Merry Christmas", es: "Feliz Navidad", closed: true },
  "1-1":   { en: "Happy New Year", es: "Feliz Año Nuevo", closed: true },
};

/** Fixed greeting shown in the festive strip next to the countdown. */
export const HOLIDAY_GREETING = {
  en: "Happy Holidays from XPanda Foam",
  es: "Felices Fiestas de parte de XPanda Foam",
} as const;

// YYYY-MM-DD → [year, month, day] (numbers). UTC math only, same convention as rollingWindow.ts.
function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y || 0, m || 0, d || 0];
}

/** True for Dec 18–31 and Jan 1–2 (any year). sched-xmas-02: start moved from Dec 21. */
export function isHolidaySeason(date: string): boolean {
  const [, m, d] = parts(date);
  return (m === 12 && d >= 18) || (m === 1 && d <= 2);
}

/** The HOLIDAY_DAYS entry for this calendar date, if any. */
export function holidayFor(date: string): HolidayDay | undefined {
  const [, m, d] = parts(date);
  return HOLIDAY_DAYS[`${m}-${d}`];
}

/** Whole days from `date` to Dec 25 of the same year (UTC). */
export function daysToChristmas(date: string): number {
  const [y, m, d] = parts(date);
  const from = Date.UTC(y, m - 1, d);
  const xmas = Date.UTC(y, 11, 25);
  return Math.round((xmas - from) / 86_400_000);
}

/** Strip text (countdown / greeting) for the window's first date. */
export function holidayStrip(date: string): { en: string; es: string } {
  const [, m, d] = parts(date);
  if (m === 12 && d < 25) {
    const n = daysToChristmas(date);
    if (n === 1) return { en: "1 day to Christmas", es: "Falta 1 día para Navidad" };
    return { en: `${n} days to Christmas`, es: `Faltan ${n} días para Navidad` };
  }
  if (m === 12 && d === 25) return { en: "Merry Christmas!", es: "¡Feliz Navidad!" };
  return { en: "Happy New Year!", es: "¡Feliz Año Nuevo!" };
}
