import { z } from "zod";
import { addDays, madridParts } from "@/lib/time";

/** The ?dia= parameter of /admin/cierre: a Madrid day up to today. */

/** Here and not in a "use client" file, whose values a server component cannot read. */
export const DAY_CLOSE_PATH = "/admin/cierre";

/** Before this Madrid hour the screen opens on yesterday: the evening's close is still the one to read (R9). */
export const YESTERDAY_UNTIL_HOUR = 6;

export function defaultCloseDay(now: Date): string {
  const { date, hour } = madridParts(now);
  return hour < YESTERDAY_UNTIL_HOUR ? addDays(date, -1) : date;
}

export interface DayChoice {
  day: string;
  /** Why another day than the asked one is shown, to say so on screen. */
  problem: string | null;
}

/** `fallback`: the day shown without a ?dia= (defaultCloseDay), and instead of one that cannot be. */
export function parseDayParam(raw: string | string[] | undefined, today: string, fallback: string = today): DayChoice {
  if (raw === undefined || raw === "") return { day: fallback, problem: null };
  const shown = fallback === today ? "hoy" : "ayer";
  const parsed = z.iso.date().safeParse(raw);
  if (!parsed.success) return { day: fallback, problem: `La fecha pedida no es válida: se muestra ${shown}.` };
  if (parsed.data > today) return { day: fallback, problem: `Ese día todavía no ha llegado: se muestra ${shown}.` };
  return { day: parsed.data, problem: null };
}
