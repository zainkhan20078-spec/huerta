import { madridParts } from "./time";

/**
 * The one rule for showing recorded stock as current stock (agreed rule R2): a product's stock
 * in a shop is current when every opening day since its first delivery there (later: since its
 * last shelf count) had sales per product. Otherwise goods may have left without a record, and
 * the screen says "s/d" instead of the ledger sum. The facts come from stock_currency().
 *
 * The till is the only source of sales, so the day still running never counts against a shop
 * whose till is on. With the till off the shop's scale sells without a record from 06:00.
 */

/** From this Madrid hour a shop with its till off is selling on its scale. */
export const SCALE_SELLS_FROM_HOUR = 6;

export interface ShopGaps {
  /** The last opening day before the asked one without sales per product. */
  gapBefore: string | null;
  /** The asked day is one itself. */
  gapOnDay: boolean;
}

/** Stock at the start of the asked day. `since`: the product's first delivery to the shop. */
export function stockKnownAtStart(since: string | undefined, gaps: ShopGaps | undefined): boolean {
  return !gaps || gaps.gapBefore === null || since === undefined || since > gaps.gapBefore;
}

/** Stock at the end of the asked day; `running` when that day is today. */
export function stockKnownAtEnd(since: string | undefined, gaps: ShopGaps | undefined, day: string, running: boolean): boolean {
  if (!stockKnownAtStart(since, gaps)) return false;
  return running || !gaps?.gapOnDay || since === undefined || since > day;
}

/**
 * Whether a shop's recorded stock of a product is current right now. `gaps` are
 * stock_currency(today)'s. `opens`: today is neither a holiday nor the shop's day off.
 */
export function stockKnownNow(since: string | undefined, gaps: ShopGaps | undefined, today: { tillOn: boolean; opens: boolean; now: Date }): boolean {
  // Never delivered: there is none, whatever the till does.
  if (since === undefined) return true;
  if (!stockKnownAtStart(since, gaps)) return false;
  return today.tillOn || !today.opens || madridParts(today.now).hour < SCALE_SELLS_FROM_HOUR;
}

/** `gaps` of the asked day with other days without complete sales added (say, a till switched halfway). */
export function withGapDays(gaps: ShopGaps | undefined, days: Iterable<string>, asked: string): ShopGaps {
  let gapBefore = gaps?.gapBefore ?? null;
  let gapOnDay = gaps?.gapOnDay ?? false;
  for (const day of days) {
    if (day === asked) gapOnDay = true;
    else if (day < asked && (gapBefore === null || day > gapBefore)) gapBefore = day;
  }
  return { gapBefore, gapOnDay };
}
