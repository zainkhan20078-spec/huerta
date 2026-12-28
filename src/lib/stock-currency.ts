/**
 * The one rule for showing recorded stock as current stock (agreed rule R2): a product's stock
 * in a shop is current when every opening day since its first delivery there (later: since its
 * last shelf count) had sales per product. Otherwise goods may have left without a record, and
 * the screen says "s/d" instead of the ledger sum. The facts come from stock_currency().
 *
 * The till is the only source of sales today, so the day still running never counts against
 * a shop.
 */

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
