import { z } from "zod";
import { addDays, formatTimeMadrid, madridParts } from "@/lib/time";
import { EXTRA_DAYS, REPORT_TIME } from "./types";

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

/** The shops open at this Madrid hour. Before it the owner is at the market with today's list; after it, today's delivery is on the shelves and the next purchase is tomorrow's. */
export const TODAY_UNTIL_HOUR = 9;

/** The day bought for without a ?dia=: today until the shops open, then tomorrow. */
export function defaultPurchaseDay(now: Date): string {
  const { date, hour } = madridParts(now);
  return hour < TODAY_UNTIL_HOUR ? date : addDays(date, 1);
}

/** Before the closing report goes out, today's sales are still coming in. */
export function stillSelling(now: Date): boolean {
  return formatTimeMadrid(now) < REPORT_TIME;
}

/** The address of a day's list: the plain one for the default day. */
export function purchaseHref(day: string, now: Date): string {
  return day === defaultPurchaseDay(now) ? PURCHASE_PATH : `${PURCHASE_PATH}?dia=${day}`;
}

/** The step after closing `day`: what to buy for the next one, or the current list after an old day. */
export function buyingAfter(day: string, now: Date): { href: string; label: string } {
  const { date: today } = madridParts(now);
  const next = addDays(day, 1);
  const target = next >= today ? next : defaultPurchaseDay(now);
  return { href: purchaseHref(target, now), label: target === today ? "Ver la compra de hoy" : "Ver la compra de mañana" };
}

/** `fallback`: the day shown without a ?dia= (defaultPurchaseDay), and instead of one that cannot be. */
export function parsePurchaseDay(raw: string | string[] | undefined, today: string, fallback: string = addDays(today, 1)): PurchaseDayChoice {
  if (raw === undefined || raw === "") return { day: fallback, problem: null };
  const parsed = z.iso.date().safeParse(raw);
  if (!parsed.success || !purchaseDays(today).includes(parsed.data)) {
    return { day: fallback, problem: `Solo se puede calcular de hoy a unos días vista: se muestra ${fallback === today ? "hoy" : "mañana"}.` };
  }
  return { day: parsed.data, problem: null };
}
