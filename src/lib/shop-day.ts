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
  /** A holiday or a day the shop does not open, with no sales. */
  | "closed"
  /** An opening day with no sales recorded: "sin datos de ventas". */
  | "missing";

export interface ShopDayFacts {
  /** Till tickets of the day; every line names its product. */
  tickets: number;
  /** A holiday of the calendar, or a weekday the shop does not open. */
  closed: boolean;
  /** A day total was given without sales per product. Nothing records one yet. */
  totalOnly?: boolean;
}

export function shopDayState({ tickets, closed, totalOnly = false }: ShopDayFacts): ShopDayState {
  if (tickets > 0) return "detail";
  if (totalOnly) return "total";
  return closed ? "closed" : "missing";
}

/** Whether the day's sales per product of a shop in this state are known. */
export function salesKnown(state: ShopDayState): boolean {
  return state === "detail" || state === "closed";
}
