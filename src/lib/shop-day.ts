/**
 * What is known about one shop's day. Missing is never zero: a day without sales per product
 * is not a day with no sales, so it gets no figures and no verdict. Later sources (a typed
 * scale total, scale rows per product) add their facts and states here.
 */

export type ShopDayState =
  /** Sales recorded product by product (till tickets). */
  | "detail"
  /** A holiday or a day the shop does not open, with no sales. */
  | "closed"
  /** An opening day with no sales recorded: "sin datos de ventas". */
  | "missing";

export interface ShopDayFacts {
  /** Till tickets of the day; every line names its product. */
  tickets: number;
  /** A holiday of the calendar, or a weekday the shop does not open. */
  closed: boolean;
}

export function shopDayState({ tickets, closed }: ShopDayFacts): ShopDayState {
  if (tickets > 0) return "detail";
  return closed ? "closed" : "missing";
}

/** Whether the day's sales figures of a shop in this state are known. */
export function salesKnown(state: ShopDayState): boolean {
  return state !== "missing";
}
