import type { ShopClosingDays } from "@/lib/closing-days";
import type { Unit } from "@/lib/quantity";

/**
 * The view model of /admin/compra. Plain serialisable data: built on the server
 * (./build.ts) and read by the screen, the filters (./view.ts) and the CSV (./csv.ts).
 * Every recommendation figure is computeForecast's own; the rest is context for the owner.
 */

/** Closing time: the nightly report goes out at 21:30, so before it the day is still selling. */
export { REPORT_TIME } from "@/lib/day-close/types";

/** How many days after tomorrow can be picked (the fiesta window of the forecast). */
export const EXTRA_DAYS = 4;

/** Calendar shown around the chosen day: from the day before to this many days after. */
export const CALENDAR_DAYS_AFTER = 8;

/**
 * What a row's figure rests on, shown with it. Today always the 7-day sales; a figure worked
 * out another way (from shelf counts, say) adds its own source and label here.
 */
export type PurchaseSource = "sales";
export const SOURCE_LABELS: Record<PurchaseSource, string> = { sales: "Ventas de los últimos 7 días" };

export interface PurchaseRow {
  source: PurchaseSource;
  id: string;
  name: string;
  category: string;
  unit: Unit;
  /** computeForecast: the crates and grams to buy. */
  crates: number;
  needed: number;
  crateSize: number;
  usualCrates: number | null;
  usualSource: "configured" | "historical" | null;
  deltaCrates: number | null;
  /** The stock computeForecast subtracted: the recorded ledger, negative shops counted as 0. */
  stock: number;
  /**
   * Current stock per shop (may be negative), in the order of PurchaseView.shops; null where it
   * is not known (a shop with days without sales since the delivery, src/lib/stock-currency.ts).
   */
  stockByShop: Array<number | null>;
  /** The known shops added up, negative ones as 0; "partial" or "unknown" when some are not known. */
  knownStock: number;
  stockShown: "full" | "partial" | "unknown";
  /** Sold in the 7 days before, and the shop days they are averaged over. */
  sold: number;
  openDays: number;
  average: number;
  weekdayFactor: number;
  fiestaMultiplier: number;
  fiestaName: string | null;
  expected: number;
  safetyBuffer: number;
  /** Expected demand with the buffer (before subtracting stock). */
  buffered: number;
  /** In plain Spanish: why this figure. */
  reasons: string[];
  /** What the figure cannot see. */
  warnings: string[];
  /** Days of the last 7 on which some shop had none left. */
  outOfStockDays: number;
  unpublishedCrates: number;
  alert: "action" | "info" | "none";
  /** Sort key of "biggest changes": |difference| to the usual order, or the crates without one. */
  magnitude: number;
}

export interface CalendarDay {
  date: string;
  /** Holiday and fiesta names, in calendar order. */
  names: string[];
  closed: boolean;
  /** Closed only because every shop takes that weekday off. */
  weekly: boolean;
}

export interface PurchaseView {
  day: string;
  today: string;
  /** Before REPORT_TIME, today's sales are still coming in. */
  stillSelling: boolean;
  shops: Array<{ id: number; name: string }>;
  /** Set when the shops are closed on `day`: nothing is recommended. */
  closed: string | null;
  /** The first day after `day` on which the shops open, when the calendar has one. */
  nextOpenDay: string | null;
  /** From the day before (or today) to CALENDAR_DAYS_AFTER days after, only days with an event. */
  calendar: CalendarDay[];
  /** Past days of the 7 on which a shop has no sales recorded: the average counts them as none. */
  missingSales: Array<{ shop: string; days: number; of: number }>;
  closingDays: ShopClosingDays[];
  /** Shops that take `day`'s weekday off (when not all do): their sales and stock are left out. */
  closedThatDay: string[];
  /** Some shop has a weekly closing day: the 7-day sales are adjusted to the days each one opens. */
  adjusted: boolean;
  rows: PurchaseRow[];
  /** Products without sales in 7 days or a usual order, left out by computeForecast. */
  skipped: number;
}
