import type { ShopClosingDays } from "@/lib/closing-days";
import type { ForecastGaps } from "@/lib/forecast/messages";
import type { Unit } from "@/lib/quantity";

/**
 * The view model of /admin/compra. Plain serialisable data: built on the server
 * (./build.ts) and read by the screen, the filters (./view.ts) and the CSV (./csv.ts).
 * Every recommendation figure is computeForecast's own, fed before closing with the stock
 * expected at closing; the rest is context for the owner.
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
  /** Of `needed`, what comes from the usual order for the shops without sales per product. */
  usualPart: number;
  /** The stock now that the advice takes off: the recorded ledger of the shops it can count, negative ones as 0. */
  stock: number;
  /** Of that stock, what is still expected to sell before closing, so it is not subtracted; 0 once closed. */
  stillToSell: number;
  /**
   * Current stock per shop (may be negative), in the order of PurchaseView.shops; null where it
   * is not known (a shop with days without sales since the delivery, src/lib/stock-currency.ts).
   */
  stockByShop: Array<number | null>;
  /** The known shops added up, negative ones as 0; "partial" or "unknown" when some are not known. */
  knownStock: number;
  stockShown: "full" | "partial" | "unknown";
  /** Sold in the 7 whole days before by the shops counted, and the days that is averaged over. */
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
  /** The one doubt that is said on the row itself, in a few words. */
  doubt: string | null;
  /** Days of the last 7 on which some shop had none left. */
  outOfStockDays: number;
  unpublishedCrates: number;
  alert: "action" | "info" | "none";
  /** The change to the usual order is large enough for the 04:30 message (alert reason baseline_delta). */
  bigChange: boolean;
  /** The day of the fiesta that raises or lowers it. */
  fiestaDate: string | null;
  /** The one reason of its row, at most a few words; "" when the category's own reason says it, "–" for no change. */
  reason: string;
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

/** One of the days whose fiestas count for the order, or that lead to the next open day. */
export interface CountedDay {
  date: string;
  /** Holiday that closes the shops, or the week's day off. */
  closed: string | null;
  /** Fiestas and what each changes: "fruta +30 %", "uvas ×3,5". */
  events: Array<{ name: string; effects: string[] }>;
  /** "−15 %": how much less or more the weekday sells; null when it is a normal day. */
  weekdayEffect: string | null;
  /** Shops that take that weekday off, when not all do. */
  closedShops: string[];
}

export interface PurchaseView {
  day: string;
  today: string;
  /** ISO time of the figures. */
  asOf: string;
  /** The five days from `day` on; from a closed day, up to four days after the next open one. */
  countedDays: CountedDay[];
  /** The fiesta of a whole category, said once for all its products. */
  categoryFiestas: Array<{ category: string; name: string; date: string; effect: string }>;
  /** Days of the 7 averaged on which the shops were closed. */
  closedLately: Array<{ date: string; name: string }>;
  /** Before REPORT_TIME, today's sales are still coming in. */
  stillSelling: boolean;
  shops: Array<{ id: number; name: string }>;
  /** Set when the shops are closed on `day`: nothing is recommended. */
  closed: string | null;
  /** The first day after `day` on which the shops open, when the calendar has one. */
  nextOpenDay: string | null;
  /** From the day before (or today) to CALENDAR_DAYS_AFTER days after, only days with an event. */
  calendar: CalendarDay[];
  /** The 7 whole days averaged: today is one only once the shops are closed. */
  week: { from: string; to: string };
  /** The shops worked out from their own sales, and what the 04:30 message says of the others. */
  counted: string[];
  gaps: ForecastGaps;
  /** Shops whose stock is not known for most of what they carry: said once, not on every row. */
  stockUnknownIn: string[];
  /** The day close can put that right for a shop counted here: with its till off nothing would, for long. */
  stockFixable: boolean;
  /** Opening days of the 7 without every sale of a counted shop: its average is of the others. */
  missingSales: Array<{ shop: string; days: number; of: number }>;
  closingDays: ShopClosingDays[];
  /** Shops that take `day`'s weekday off (when not all do): their sales and stock are left out. */
  closedThatDay: string[];
  /** The shops counted have sales on a different number of days: their sum is brought to the same one. */
  adjusted: boolean;
  rows: PurchaseRow[];
  /** Products without sales in 7 days or a usual order, left out by computeForecast. */
  skipped: number;
}
