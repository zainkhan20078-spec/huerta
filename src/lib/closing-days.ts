/**
 * Weekly closing days per shop (shops.closed_weekdays, migration 20261228100200; what they were
 * before a change: shop_weekly_closings, 20261230000000). Weekdays are 0 = Sunday .. 6 = Saturday,
 * as weekdayOf() returns. null: the owner has not set them, and every figure stays as it was.
 * Client-safe.
 */
import type { CalendarEventRow } from "./forecast/advisor";
import { addDays, weekdayOf } from "./time";

export interface ShopClosingDays {
  id: number;
  name: string;
  /** As they are now. */
  weekdays: number[] | null;
  /** From which day each choice holds, oldest first. A day before the first one follows it. */
  history?: ReadonlyArray<{ from: string; weekdays: readonly number[] }>;
}

/** Where the owner sets them (ClosingDaysSettings in "Funciones"). */
export const CLOSING_DAYS_HREF = "/admin/ajustes#cierre-semanal";

/** Why a shop was closed on a day: its weekly day off (also the rows v_calendar_events adds)… */
export const WEEKLY_CLOSURE_NAME = "Cierre semanal";
/** …or because the owner said it did not open (shop_closed_days). */
export const NOT_OPENED_NAME = "No abrió";
const WEEKLY_CLOSURE_ID = "00000000-0000-0000-0000-000000000000";

export function isWeeklyClosure(affectedProductIds: readonly string[]): boolean {
  return affectedProductIds.length === 1 && affectedProductIds[0] === WEEKLY_CLOSURE_ID;
}

/** Whether that day was the shop's weekly day off, by what the owner had said then. */
export function closesWeekly(settings: readonly ShopClosingDays[], shopId: number, day: string): boolean {
  const shop = settings.find((s) => s.id === shopId);
  const inForce = shop?.history?.findLast((h) => h.from <= day) ?? shop?.history?.[0];
  return (inForce?.weekdays ?? shop?.weekdays)?.includes(weekdayOf(day)) ?? false;
}

const closure = (event_date: string, event_name: string): CalendarEventRow => ({ event_date, event_name, demand_multiplier: 1, affected_categories: [], affected_product_ids: [WEEKLY_CLOSURE_ID], shops_closed: true });

/** A day no shop opens, though not all of them rest on that weekday: the owner said so. */
export const noShopOpens = (day: string): CalendarEventRow => closure(day, NOT_OPENED_NAME);

/**
 * The days from `from` to `to` that no shop opens because all rest on that weekday, as events of
 * the calendar. A usual day off says nothing of the demand, and asks nobody to buy ahead.
 */
export function weeklyClosures(settings: readonly ShopClosingDays[], from: string, to: string): CalendarEventRow[] {
  const out: CalendarEventRow[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (settings.length === 0 || !settings.every((s) => closesWeekly(settings, s.id, day))) continue;
    out.push(closure(day, WEEKLY_CLOSURE_NAME));
  }
  return out;
}

export function closingDaysUnset(settings: readonly ShopClosingDays[]): boolean {
  return settings.some((s) => s.weekdays === null);
}

/** Monday first, as a Spanish week is read. */
export const WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

