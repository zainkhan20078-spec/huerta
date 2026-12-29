import { z } from "zod";
import { addDays, madridParts, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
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

/** The shops open at this Madrid hour. Before it the owner is at the market with today's list; after it, today's delivery is on the shelves and the next purchase is tomorrow's. */
export const TODAY_UNTIL_HOUR = 9;

/** The day bought for without a ?dia=: today until the shops open, then tomorrow. */
export function defaultPurchaseDay(now: Date): string {
  const { date, hour } = madridParts(now);
  return hour < TODAY_UNTIL_HOUR ? date : addDays(date, 1);
}

/** Until this hour today's list stays, once he has written an order for it: it is what he took to the market. */
export const TODAY_WITH_ORDER_UNTIL_HOUR = 12;

/** How far ahead the next opening day is looked for. */
export const NEXT_OPENING_WITHIN = 5;

/**
 * The day shown without a ?dia= while he writes his orders: today before 9, and until 12 with an order
 * of his; after that the next day on which any shop opens, up to five days ahead; if none, today.
 */
export function orderingDay(now: Date, { writtenToday, opens }: { writtenToday: boolean; opens: (day: string) => boolean }): string {
  const { date, hour } = madridParts(now);
  if (hour < TODAY_UNTIL_HOUR || (hour < TODAY_WITH_ORDER_UNTIL_HOUR && writtenToday)) return date;
  for (let ahead = 1; ahead <= NEXT_OPENING_WITHIN; ahead += 1) {
    if (opens(addDays(date, ahead))) return addDays(date, ahead);
  }
  return date;
}

/** Said where the list opens past tomorrow, which it only does when no shop opens in between; null otherwise. */
export function skippedToSentence(day: string, today: string): string | null {
  if (day <= addDays(today, 1)) return null;
  return `Mañana no abre ninguna tienda: esta compra es para el ${WEEKDAY_NAMES_ES[weekdayOf(day)]} ${Number(day.slice(8, 10))}.`;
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
