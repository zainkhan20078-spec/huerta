import type { BuyingInputs } from "@/lib/buying";
import { SOLD_OUT_MAX } from "@/lib/day-close/types";
import { roundHalfUp } from "@/lib/money";
import { addDays, weekdayOf } from "@/lib/time";
import { dayOfWeekFactorPercent, pickFiesta, type CalendarEventRow, type ForecastInputRow } from "./advisor";
import type { ShopFacts } from "./shop-facts";

/**
 * What the shelf counts say of a product in the shops whose sales nobody wrote down (LMO.md, feature M). Only two closing
 * counts give a use per day (decision 91); a count at another hour shows stock and no more. Only the buying advice reads this,
 * so that no revenue or margin can rest on it. Every window counts from the day bought for. Pure.
 */

/** A use per day rests on counts while at most this many opening days lie between the last one and the day bought for. */
export const FRESH_OPENING_DAYS = 3;

export type CountEstimate = BuyingInputs["counts"][number];

export interface ShopUse {
  shopId: number;
  /** Grams that left the shelf in `days` opening days. */
  grams: number;
  days: number;
  estimate: CountEstimate;
}

export interface ShopStock {
  shopId: number;
  /** What the count leaves for the day bought for; never under 0. */
  grams: number;
  countedAt: string;
  /** Something was taken off for the opening days after the count. */
  lessExpected: boolean;
}

export interface ProductUse {
  /** The shops worked out by counts. */
  uses: ShopUse[];
  /** Stock from a count, of those shops and of shops with sales whose stock is not known. */
  stock: ShopStock[];
  /** Shops where less than nothing left the shelf: a delivery was written down wrong. */
  review: number[];
  /** Shops that have none left, and whether that is every shop that gets it. */
  soldOut: number[];
  soldOutEverywhere: boolean;
}

/** Opening days of the shop after `from` and before `day`. */
function openingDaysBetween(shop: ShopFacts, from: string, day: string): string[] {
  const out: string[] = [];
  for (let d = addDays(from, 1); d < day; d = addDays(d, 1)) if (shop.opensOn(d)) out.push(d);
  return out;
}

export function shopUses(
  buying: Pick<BuyingInputs, "counts" | "shops" | "waiting">,
  { day, shops, products, events }: { day: string; shops: readonly ShopFacts[]; products: ReadonlyArray<Pick<ForecastInputRow, "product_id" | "category_bracket">>; events: readonly CalendarEventRow[] },
): Map<string, ProductUse> {
  const key = (shopId: number, productId: string) => `${shopId}:${productId}`;
  const rows = new Map(buying.shops.map((r) => [key(r.shop_id, r.product_id), r]));
  const estimates = new Map(buying.counts.map((c) => [key(c.shop_id, c.product_id), c]));
  const waiting = new Set(buying.waiting.map((w) => key(w.shop_id, w.product_id)));
  const open = shops.filter((s) => s.opensThen);
  return new Map(
    products.map((p): [string, ProductUse] => {
      const out: ProductUse = { uses: [], stock: [], review: [], soldOut: [], soldOutEverywhere: false };
      let carry = 0;
      for (const shop of open) {
        const k = key(shop.id, p.product_id);
        const row = rows.get(k);
        const estimate = estimates.get(k);
        // With crates waiting for their price the shelf is not empty, whatever the record says (decision 92).
        const nothing = !waiting.has(k) && !row?.arrived_since && row?.counted === 0 && (row.counted_days_ago ?? Infinity) <= FRESH_OPENING_DAYS;
        const recorded = !waiting.has(k) && row?.basis === "current" && row.quantity <= SOLD_OUT_MAX.g;
        const gets = waiting.has(k) || row?.received_lately === true || nothing;
        if (gets) carry += 1;
        if (gets && (nothing || recorded)) out.soldOut.push(shop.id);

        let perDay: number | null = null;
        if (shop.salesKnown) {
          perDay = (shop.soldBefore.get(p.product_id) ?? 0) / shop.soldDays;
        } else if (estimate) {
          // Its last closing count, by the calendar: a later count at another hour does not make it fresher.
          const last = estimate.last_at === row?.counted_at && row.counted_days_ago !== null;
          const ago = last ? row.counted_days_ago! : openingDaysBetween(shop, closingDayOf(estimate.last_at), day).length;
          const impossible = estimate.used < 0 || (estimate.used === 0 && (estimate.received > 0 || estimate.transfers > 0));
          if (impossible) out.review.push(shop.id);
          else if (ago <= FRESH_OPENING_DAYS) {
            out.uses.push({ shopId: shop.id, grams: estimate.used, days: estimate.days, estimate });
            perDay = estimate.used / estimate.days;
          }
        }
        // Where the sales are known and so is the stock, the record says it. Else a count can.
        if (perDay === null || (shop.salesKnown && shop.stockOf(p.product_id) !== null)) continue;
        if (!row || row.basis === "none" || row.counted_at === null || row.counted_day === null) continue;
        if (shop.salesKnown && (row.counted_days_ago ?? Infinity) > FRESH_OPENING_DAYS) continue;
        const since = openingDaysBetween(shop, row.counted_day, day).filter((d) => !shop.soldOn.has(d));
        const expected = since.reduce((acc, d) => acc + roundHalfUp((perDay! * dayOfWeekFactorPercent(weekdayOf(d)) * pickFiesta(d, events, p).hundredths) / 10_000, 0), 0);
        out.stock.push({ shopId: shop.id, grams: Math.max(0, row.quantity - expected), countedAt: row.counted_at, lessExpected: expected > 0 });
      }
      out.soldOutEverywhere = out.soldOut.length > 0 && out.soldOut.length === carry;
      return [p.product_id, out];
    }),
  );
}

/** The evening a closing count belongs to: until six it is still yesterday's. */
function closingDayOf(countedAt: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(new Date(Date.parse(countedAt) - 6 * 3_600_000));
}
