/**
 * Weekly closing days per shop (shops.closed_weekdays, migration 20261228100200). Weekdays
 * are 0 = Sunday .. 6 = Saturday, as weekdayOf() returns. null: the owner has not set them,
 * and every figure stays as it was. Client-safe.
 */
import { weekdayOf } from "./time";

export interface ShopClosingDays {
  id: number;
  name: string;
  weekdays: number[] | null;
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

export function closesWeekly(settings: readonly ShopClosingDays[], shopId: number, day: string): boolean {
  return settings.find((s) => s.id === shopId)?.weekdays?.includes(weekdayOf(day)) ?? false;
}

export function closingDaysUnset(settings: readonly ShopClosingDays[]): boolean {
  return settings.some((s) => s.weekdays === null);
}

/** Monday first, as a Spanish week is read. */
export const WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

