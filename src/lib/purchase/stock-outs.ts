import { SOLD_OUT_MAX } from "@/lib/day-close/types";
import type { Unit } from "@/lib/quantity";
import { addDays } from "@/lib/time";

/** Further below zero than this and the record is wrong (goods sold before they were written down), not the shelf empty. */
const RECORD_SHORT: Record<Unit, number> = { g: 1_000, unit: 1 };

/**
 * Days on which a shop had none of a product left. The 7-day average counts them as days of
 * sales, so it reads lower than the demand: the screen says so instead of changing the formula.
 * A shop counts for a product only if it sold it somewhere in the history given.
 */

export interface StockHistory {
  current: Array<{ shop_id: number; product_id: string; grams: number }>;
  opening: Array<{ shop_id: number; product_id: string; grams: number }>;
  days: Array<{ shop_id: number; product_id: string; day: string; net_grams: number; sold_grams: number; count_grams?: number }>;
  unpublished: Array<{ shop_id: number; product_id: string; crates: number }>;
}

export interface OutOfStockWindow {
  /** First day of the history (opening stock is its start). */
  from: string;
  /** The days to count, inclusive: the 7 days the average is taken over, up to today. */
  countFrom: string;
  countTo: string;
  /** Days the shops were closed: not counted. */
  closed: ReadonlySet<string>;
  /** A shop's own closing days: not counted for that shop. */
  closedShop?: (shopId: number, day: string) => boolean;
  /** The last day a shop's stock was restarted from zero ("Empezar de cero"); null = never. */
  restartedOn?: (shopId: number) => string | null;
}

/** Product id -> number of days of the window on which some shop that sells it had none left. */
export function outOfStockDays(history: StockHistory, window: OutOfStockWindow, unit: Unit = "g"): Map<string, number> {
  const series = new Map<string, { shopId: number; productId: string; opening: number; net: Map<string, number>; sold: boolean }>();
  const entry = (shopId: number, productId: string) => {
    const key = `${shopId}:${productId}`;
    let s = series.get(key);
    if (!s) series.set(key, (s = { shopId, productId, opening: 0, net: new Map(), sold: false }));
    return s;
  };
  for (const o of history.opening) entry(o.shop_id, o.product_id).opening = o.grams;
  for (const d of history.days) {
    const s = entry(d.shop_id, d.product_id);
    s.net.set(d.day, d.net_grams);
    if (d.sold_grams > 0) s.sold = true;
  }

  const outDays = new Map<string, Set<string>>();
  for (const s of series.values()) {
    if (!s.sold) continue;
    let balance = s.opening;
    const restart = window.restartedOn?.(s.shopId) ?? null;
    /** Restarted, and nothing has arrived since: what is on the shelf is not known. */
    let blind = false;
    for (let day = window.from; day <= window.countTo; day = addDays(day, 1)) {
      balance += s.net.get(day) ?? 0;
      if (day === restart) blind = true;
      if (balance > SOLD_OUT_MAX[unit]) blind = false;
      if (blind) continue;
      if (day < window.countFrom || window.closed.has(day) || window.closedShop?.(s.shopId, day) || balance > SOLD_OUT_MAX[unit] || balance < -RECORD_SHORT[unit]) continue;
      const days = outDays.get(s.productId) ?? new Set<string>();
      days.add(day);
      outDays.set(s.productId, days);
    }
  }
  return new Map([...outDays].map(([productId, days]) => [productId, days.size]));
}
