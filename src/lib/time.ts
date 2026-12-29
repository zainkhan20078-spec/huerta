/**
 * Business time helpers. All business days are Europe/Madrid calendar days,
 * regardless of where the server (Vercel: UTC) runs.
 */

export const APP_TIME_ZONE = "Europe/Madrid";

const partsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface MadridParts {
  /** YYYY-MM-DD in Europe/Madrid */
  date: string;
  /** 0 = Sunday … 6 = Saturday (same as PostgreSQL extract(dow) and JS getDay) */
  weekday: number;
  hour: number;
  minute: number;
}

export function madridParts(at: Date = new Date()): MadridParts {
  const parts = Object.fromEntries(partsFmt.formatToParts(at).map((p) => [p.type, p.value]));
  const weekday = WEEKDAYS[parts.weekday ?? ""];
  if (weekday === undefined) throw new Error(`Unexpected weekday part: ${parts.weekday}`);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

/** Today's Madrid date as YYYY-MM-DD. */
export function madridToday(at: Date = new Date()): string {
  return madridParts(at).date;
}

/** Adds whole days to a YYYY-MM-DD date string (calendar arithmetic, DST-safe). */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) throw new RangeError(`Invalid ISO date: ${isoDate}`);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Weekday (0=Sun) of a YYYY-MM-DD date string. */
export function weekdayOf(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) throw new RangeError(`Invalid ISO date: ${isoDate}`);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export const WEEKDAY_NAMES_ES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"] as const;
export const WEEKDAY_NAMES_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const timeFmt = new Intl.DateTimeFormat("es-ES", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dateFmt = new Intl.DateTimeFormat("es-ES", { timeZone: APP_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" });

const monthFmt = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", month: "long" });

/** "lunes 28 de diciembre" for the business day "2026-12-28". */
export function formatLongDayEs(isoDate: string): string {
  const [, month, day] = isoDate.split("-").map(Number);
  if (!month || !day) throw new RangeError(`Invalid ISO date: ${isoDate}`);
  const monthName = monthFmt.format(new Date(Date.UTC(2000, month - 1, 1)));
  return `${WEEKDAY_NAMES_ES[weekdayOf(isoDate)]} ${day} de ${monthName}`;
}

/**
 * "a las 21:40", "ayer a las 21:40", "el lunes a las 21:40", "el 28 de diciembre a las 21:40": a time that may be
 * of another day than `today` (the shops' date), so that it is never read as today's.
 */
export function sayWhen(at: Date | string, today: string): string {
  const day = madridToday(new Date(at));
  const ago = daysBetween(day, today);
  const when = ago === 0 ? "" : ago === 1 ? "ayer " : ago > 1 && ago <= 6 ? `el ${WEEKDAY_NAMES_ES[weekdayOf(day)]} ` : `el ${formatLongDayEs(day).replace(/^\S+ /, "")} `;
  return `${when}a las ${formatTimeMadrid(at)}`;
}

/** "14:05" in Madrid time. */
export function formatTimeMadrid(at: Date | string): string {
  return timeFmt.format(typeof at === "string" ? new Date(at) : at);
}

/** "16/12/2026" in Madrid time. */
export function formatDateMadrid(at: Date | string): string {
  return dateFmt.format(typeof at === "string" ? new Date(at) : at);
}
