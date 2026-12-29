import type { CashDay, ClosingOverview, OtherPriceDifference } from "@/lib/closing/types";
import type { Unit } from "@/lib/quantity";
import type { ShopDay, ShopDayState } from "@/lib/shop-day";
import type { ReviewItem } from "./review";

/**
 * The view model of /admin/cierre. Plain serialisable data: built on the server
 * (./build.ts) and read by the screen, the filters (./view.ts) and the CSV (./csv.ts).
 * Quantities are integers in the product's unit (grams for everything weighed) and
 * money is integer cents.
 */

/** Madrid time at which the closing report is sent (vercel.json runs it at 21:30). */
export const REPORT_TIME = "21:30";

/** High waste: at least this much… */
export const HIGH_WASTE_MIN: Record<Unit, number> = { g: 500, unit: 1 };
/** …and more than this share of what was there to sell (opening + received + transfers in). */
export const HIGH_WASTE_PERCENT = 5;
/** Sold out: at most this much left in a shop that sold the product that day. */
export const SOLD_OUT_MAX: Record<Unit, number> = { g: 99, unit: 0 };

/** Till lines of goods by unit that took something else than the price and offer of their moment (rpc day_close). */
export interface UnitDifference {
  shopIndex: number;
  productId: string;
  name: string;
  units: number;
  amountCents: number;
  listCents: number;
}

/** One shop's figures of one product, or their sum over shops or products. */
export interface Figures {
  opening: number;
  /** Deliveries published that day (records). */
  received: number;
  /** Approved transfers (records). */
  transferIn: number;
  transferOut: number;
  /** Till sale lines, the figure of the nightly report (records). */
  sold: number;
  /** From the ledger: a waste entry has no other record. */
  waste: number;
  /** Stock at the end of the day, from the ledger. */
  closing: number;
  /** Ledger movements of any other kind, by kind (signed). Empty for the kinds known today. */
  other: Record<string, number>;
  /** closing − (opening + received + transferIn − transferOut − sold − waste + other). 0 when it adds up. */
  difference: number;
  revenueCents: number;
  /** Margin of the lines whose cost is known; null when none of them has one. */
  marginCents: number | null;
  linesWithoutCost: number;
}

export type Source = "sold" | "received" | "transferIn" | "transferOut";

/** A figure on which the records and the ledger disagree. */
export interface SourceGap {
  shopIndex: number;
  source: Source;
  records: number;
  ledger: number;
}

export interface DayCloseProduct {
  id: string;
  name: string;
  category: string;
  /** What every quantity of this product is in. */
  unit: Unit;
  /** One per shop, in the order of DayCloseView.shops. The stock figures count only where `stock` says so. */
  shops: Figures[];
  /** Same order as shops. */
  stock: StockKnowledge[];
  /** All shops added up; unknown figures (stock, sales) left out. */
  total: Figures;
  coverage: { opening: Coverage; closing: Coverage };
  /** Crates left at each shop that were not in stock at the end of the day. */
  unpublishedCrates: number[];
  gaps: SourceGap[];
  /** Shop indexes with each exception. */
  negative: number[];
  highWaste: number[];
  soldOut: number[];
  offList: number[];
  /** Waste where the stock is unknown: listed, not judged high or not. */
  wasteUnjudged: number[];
  /** Grams per crate, to say stock in crates. */
  /** null: not known, or a stored weight no crate can have. */
  crateSize: number | null;
  /**
   * The shops whose figures of this product add up (stock and sales known), summed: opening +
   * received + transfers − sold − waste = closing. `sumLeftOut` are the others.
   */
  sum: Figures;
  sumLeftOut: number[];
}

/**
 * The day in kilos, "Había + Entró ± Traspasos − Vendido − Merma = Queda". null: not known.
 * A shop's opening or closing is unknown when any of its products' stock is.
 */
export interface KiloSum {
  opening: number | null;
  received: number;
  transferIn: number;
  transferOut: number;
  sold: number | null;
  waste: number;
  other: Record<string, number>;
  closing: number | null;
  difference: number;
  /** Products of this shop whose stock is not known. */
  unknownStock: number;
}

export interface ShopSummary {
  name: string;
  revenueCents: number;
  tickets: number;
  marginCents: number;
  /** null when no sale line had a known cost. */
  marginPercent: number | null;
  linesWithoutCost: number;
  /** False: what the shop took is not known (or not all of it): "s/d", and it is in no sum. */
  moneyKnown: boolean;
  /** False: a scale's total without tickets says nothing of cash, card or Bizum. */
  splitKnown: boolean;
  /** False: the scale does not say how many tickets. */
  ticketsKnown: boolean;
  /** Of the takings, what a scale gave: no payment method says it. */
  scaleCents: number;
  cashCents: number;
  cardCents: number;
  bizumCents: number;
  /** What the till headers add up to; revenueCents and tickets when the day adds up. */
  paidCents: number;
  paidTickets: number;
}

export interface OffListSale {
  shopIndex: number;
  productId: string;
  name: string;
  soldPriceCents: number;
  listPriceCents: number;
  lines: number;
  /** Taken minus what the list price would have taken. */
  differenceCents: number;
}

export interface UnpublishedDelivery {
  shopIndex: number;
  productId: string;
  name: string;
  crates: number;
}

/** "unchecked": there are no sales per product to check against. */
export type Verdict = "balanced" | "unbalanced" | "unchecked";

export interface DayCloseShop {
  id: number;
  name: string;
  state: ShopDayState;
  /** The holiday that closed it, when one did. */
  closure: string | null;
  verdict: Verdict;
  /** False: sales, takings and margin are unknown, not zero. */
  salesKnown: boolean;
  /** The shop's till is off now: its scale sells without a record. */
  tillOff: boolean;
  /** Its stock was restarted on this day ("Empezar de cero"). */
  restarted: boolean;
  /** Its till was off for part of this day: its sales are not complete. */
  partDay: boolean;
  /** The shop's day as shop_day_sales() knows it. */
  record: ShopDay;
  /** "Ventas de la balanza" is on there: its total is typed when it closes. */
  typesTotals: boolean;
}

/** A shop whose stock is not known now, and what would put it right (rule R2). */
export interface StockFix {
  shopIndex: number;
  /** The latest day without complete sales since the stock is counted from. */
  day: string;
  /** That day has no tickets, so the owner may say the shop did not open. */
  canMarkClosed: boolean;
}

/** Whether a product's recorded stock in a shop is current (src/lib/stock-currency.ts). */
export interface StockKnowledge {
  opening: boolean;
  closing: boolean;
}

/** How much of the shops holding a product a total's stock covers. */
export type Coverage = "all" | "partial" | "none";

export interface MoneyGap {
  shopIndex: number;
  revenueCents: number;
  paidCents: number;
  tickets: number;
  paidTickets: number;
}

export interface DayCloseView {
  /** Goods sold by unit, apart: present only on a day that has some. */
  unitProducts?: DayCloseProduct[];
  /** Their day in units, as `kilos` is in grams. */
  units?: DayCloseView["kilos"];
  unitDifferences?: UnitDifference[];
  day: string;
  /** Each shop's evening (rpc closing_overview), where the page asked for it and it could be read. */
  closings?: ClosingOverview["shops"];
  /** The day is today: a shop without a sale has sold nothing yet, it is not missing data. */
  openDay: boolean;
  shops: DayCloseShop[];
  summary: { shops: ShopSummary[]; total: ShopSummary };
  products: DayCloseProduct[];
  /** Ledger movement kinds of the day that have no column of their own, sorted. */
  otherKinds: string[];
  offList: OffListSale[];
  /** Lines of the shops' own scales away from the published price, with what the prices of before would have come to. */
  scaleOffList?: Array<OtherPriceDifference & { shopIndex: number; name: string }>;
  unpublished: UnpublishedDelivery[];
  /** Tickets that reached the server after the closing report's time; laterDay = after midnight. */
  /** When the night's message read its figures, "21:50"; null: none went out, so none left anything out. */
  reportTime?: string | null;
  lateSales: { tickets: number; totalCents: number; laterDayTickets: number; shopIndexes: number[] };
  checks: {
    /** Unbalanced when any shop with sales data is; else unchecked when a shop lacks it. */
    verdict: Verdict;
    /** Shop × product pairs compared (shops with sales data). */
    rowsChecked: number;
    rowsWithDifference: number;
    moneyGaps: MoneyGap[];
  };
  /** True until the owner has set every shop's weekly closing days. */
  closingDaysUnset: boolean;
  /** Shops whose stock can be put right now. */
  stockFixes: StockFix[];
  /**
   * Per shop, and the shops whose sum is complete added up; `leftOut` are the others, and
   * total is null when there is none. The day still running counts "nothing sold yet" as 0.
   */
  kilos: { shops: KiloSum[]; total: KiloSum | null; leftOut: number[] };
  /** Every exception, worst first (./review.ts). */
  review: ReviewItem[];
  /** Each shop's drawer that evening, in the order of `shops`; null where it is not counted. Absent: no shop counts. */
  drawer?: (CashDay | null)[];
}
