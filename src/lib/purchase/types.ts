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
export type PurchaseSource = "sales" | "mixed" | "counts";
export const SOURCE_LABELS: Record<PurchaseSource, string> = { sales: "Ventas de los últimos 7 días", mixed: "Ventas de los últimos 7 días y recuentos", counts: "Recuentos" };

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
  /** What is not from sales and the record alone: set only where counts or a usual part enter, or something is to be said of it. */
  estimate?: RowEstimate;
  /** The doubt is one to act on: amber. */
  doubtAmber?: boolean;
  /** Set while he can write his order or see its money (./order.ts). `crates` is then what counts: his number, else the calculated one. */
  own?: OwnLine;
  /** Packaged goods: on the list although there is nothing to buy yet. */
  listed?: boolean;
  /** Packaged goods on the list only because he wrote a number: why the calculation does not ask for them. */
  kept?: string;
  /** Packaged goods: how many cases cannot be said before somebody counts. Shown as "–", never as 0. */
  unsure?: boolean;
}

export interface RowEstimate {
  /** Not every shop in the figure has sales: it is "Estimado", never "Calculado" (decision 10). */
  estimated: boolean;
  /** The shops worked out by their counts, and those in it by their part of the usual order. */
  counts: Array<{ shopId: number; shop: string; grams: number; days: number; first: CountPoint; last: CountPoint; received: number; transfers: number; waste: number }>;
  usualShops: string[];
  /** Stock taken off that comes from a count, by shop. */
  stock: Array<{ shopId: number; shop: string; grams: number; countedAt: string; lessExpected: boolean }>;
  /** The last count of a shop whose stock is not otherwise known. */
  counted: Array<{ shopId: number; grams: number; countedAt: string }>;
}

export interface CountPoint {
  id: string;
  at: string;
  grams: number;
}

/** A count of the last evening that cannot be right by the record. */
export interface OddCountLine {
  shop: string;
  product: string;
  words: string;
  /** The evening it was counted. */
  day: string;
  productId: string;
  /** What that shop's record says now; left out where nobody knows. */
  now?: number;
  /** Every count of that evening that stands. */
  ids: string[];
}

export interface OwnLine {
  /** The advice's figure; null = it has none for this product. */
  calculated: number | null;
  /** What he wrote; null = nothing. */
  mine: number | null;
  /** The calculation he saw when he wrote; null = it had none. */
  calculatedThen: number | null;
  /** The calculation has moved away from that: "Ahora salen 5". */
  marked: boolean;
  /** Belongs to "Lista" even with 0 crates: rows do not leave while he edits. */
  listed: boolean;
  lastBought: { day: string | null; crates: number } | null;
  /** The crates to buy, in euro cents; null = no price known: never 0. */
  cents: number | null;
  /** With its own tax, per kilo or unit; null = no price. */
  costPerUnit: number | null;
  /** The day of that price, when it is older than two weeks. */
  oldCostDay: string | null;
  /** The usual order of this weekday worked out from what was bought (crates null = only now and then), and the one set by hand. */
  usual: { crates: number | null; average: number; bought: number; of: number } | null;
  byHand: number | null;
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
  /** Packaged goods above their minimum, on no list. Set while packaged goods are used: a number he wrote brings one back (./order.ts). */
  quiet?: PurchaseRow[];
  /** Count id -> every count of its shop, product and evening that stands: "Anular" takes back all the answers. */
  countIds?: Record<string, string[]>;
  oddCounts?: OddCountLine[];
  /** Products without sales in 7 days or a usual order, left out by computeForecast. */
  skipped: number;
  /** Set while "buy_order" or "buy_budget" is on; without it the screen is the released one. */
  order?: OrderState;
  /** Packaged goods a shop carries without a minimum: nothing warns of them. */
  noMinimum?: number;
}

export interface OrderState {
  /** "buy_order": his numbers show and can be changed. */
  writing: boolean;
  /** "buy_budget": euros show. */
  money: boolean;
  /** When the order was last changed; null = nothing written. */
  updatedAt: string | null;
  /** Lines of his that say something: a number to buy, or a no to one calculated. */
  mine: number;
  /** Every calculated figure is his: nothing on the screen can still change. */
  allMine: boolean;
  /** Names of the marked rows. */
  marked: string[];
  /** The budget that applies and where it comes from; amount null = none. */
  budget: { amount: number | null; from: "day" | "last" | "none" | "unsaid"; day?: string | null };
  total: OrderTotal;
}

export interface OrderTotal {
  /** Of weighed goods. Cases of packaged goods are never added to them. */
  crates: number;
  packaged?: number;
  /** Products with crates to buy. */
  products: number;
  /** Of the lines with a price; 0 when `priced` is 0. */
  cents: number;
  priced: number;
  /** Products to buy whose price nobody knows. */
  unpriced: number;
}
