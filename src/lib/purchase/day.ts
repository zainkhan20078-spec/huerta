import { z } from "zod";
import { addDays } from "@/lib/time";
import { EXTRA_DAYS } from "./types";

/** ?dia= of /admin/compra: the day to buy for, from today to the end of the forecast's window. */

/**
 * Here and not in a component: a server component that imports a value from a "use client"
 * file gets a stub instead of the string, and its links break.
 */
export const PURCHASE_PATH = "/admin/compra";

export interface PurchaseDayChoice {
  day: string;
  problem: string | null;
}

/** Today, tomorrow and the EXTRA_DAYS after it. */
export function purchaseDays(today: string): string[] {
  return Array.from({ length: EXTRA_DAYS + 2 }, (_, i) => addDays(today, i));
}

export function parsePurchaseDay(raw: string | string[] | undefined, today: string): PurchaseDayChoice {
  const tomorrow = addDays(today, 1);
  if (raw === undefined || raw === "") return { day: tomorrow, problem: null };
  const parsed = z.iso.date().safeParse(raw);
  if (!parsed.success || !purchaseDays(today).includes(parsed.data)) {
    return { day: tomorrow, problem: "Solo se puede calcular de hoy a unos días vista: se muestra mañana." };
  }
  return { day: parsed.data, problem: null };
}
