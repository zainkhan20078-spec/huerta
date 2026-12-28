/**
 * What is known about one shop's day. Missing is never zero: a day without sales per product
 * is not a day with no sales, so it gets no figures and no verdict. Later sources (a typed
 * scale total, scale rows per product) add their facts and states here.
 */

export type ShopDayState =
  /** Sales recorded product by product (till tickets). */
  | "detail"
  /** Only the day's total (a shop selling on its scale): money, but no sales per product. */
  | "total"
  /** A holiday, a day the shop does not open or one the owner marked as not opened, with no sales. */
  | "closed"
  /** Today, with the till on: nothing sold yet. */
  | "not_yet"
  /** An opening day with no sales recorded: "sin datos de ventas". */
  | "missing";

export interface ShopDayFacts {
  /** Till tickets of the day; every line names its product. */
  tickets: number;
  /** A holiday of the calendar, a weekday the shop does not open, or a day marked "no abrió". */
  closed: boolean;
  /** The day is today and the shop records its sales with the till: no ticket yet is nothing sold. */
  running?: boolean;
  /** A day total was given without sales per product. Nothing records one yet. */
  totalOnly?: boolean;
}

export function shopDayState({ tickets, closed, totalOnly = false, running = false }: ShopDayFacts): ShopDayState {
  if (tickets > 0) return "detail";
  if (totalOnly) return "total";
  if (closed) return "closed";
  return running ? "not_yet" : "missing";
}

/** Whether the day's sales per product of a shop in this state are known. */
export function salesKnown(state: ShopDayState): boolean {
  return state === "detail" || state === "closed" || state === "not_yet";
}
