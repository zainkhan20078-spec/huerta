import { z } from "zod";
import { formatDateMadrid, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

/** The ?dia= parameter of /admin/cierre: a Madrid day up to today. */

export interface DayChoice {
  day: string;
  /** Why another day than the asked one is shown, to say so on screen. */
  problem: string | null;
}

export function parseDayParam(raw: string | string[] | undefined, today: string): DayChoice {
  if (raw === undefined || raw === "") return { day: today, problem: null };
  const parsed = z.iso.date().safeParse(raw);
  if (!parsed.success) return { day: today, problem: "La fecha pedida no es válida: se muestra hoy." };
  if (parsed.data > today) return { day: today, problem: "Ese día todavía no ha llegado: se muestra hoy." };
  return { day: parsed.data, problem: null };
}

/** "lunes 28/12/2026". */
export function longDay(day: string): string {
  // Noon UTC is that calendar day in Madrid all year.
  return `${WEEKDAY_NAMES_ES[weekdayOf(day)]} ${formatDateMadrid(`${day}T12:00:00Z`)}`;
}
