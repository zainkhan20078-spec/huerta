/**
 * What each owner screen is for, in one line, for the visitor of the public demo who reads no
 * Spanish (InEnglish: a shop's build shows none of it). The frames shown while loading have the
 * same line, so nothing moves when the screen arrives.
 */
export const SCREENS_IN_ENGLISH = {
  dashboard: "Today's sales in the three shops.",
  unloading: "Check deliveries, set prices, publish them to the shops.",
  dayClose: "Close the day: opening stock + deliveries − sales − waste = what is left.",
  purchase: "What to buy for tomorrow, and why.",
  /** Bought for today, or for a day further ahead. */
  purchaseOtherDay: "What to buy for that day, and why.",
  /** While he writes his order. */
  purchaseOrder: "What to buy and what it costs. Change a number: it is your order.",
  purchaseClosed: "The shops are closed that day: there is nothing to buy.",
  settings: "Switch features on or off, shop by shop.",
} as const;
