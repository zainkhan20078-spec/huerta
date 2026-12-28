import { computeForecast, type CalendarEventRow, type ForecastInputRow } from "./advisor";

/**
 * A step before computeForecast, for a list read while the shops are still selling. The list for
 * tomorrow subtracts the stock; in the morning that is the whole delivery, most of which will be
 * sold before tonight, and the list came out almost empty. So it subtracts what will be left. In
 * each shop, because what one has over does not serve another's customers:
 *
 *   still to sell = max(0, the shop's expected demand of today − what it has sold so far)
 *   will be gone  = min(what it has, still to sell)
 *
 * and then only for the shops whose stock the formula adds up, those that open on the day bought
 * for: what a shop that rests tomorrow sells this afternoon is not taken off the others' shelves.
 *
 * The expected demand is the formula's own, computeForecast for today over that shop's sales. While
 * the day sells as expected the list does not move; once closed nothing is still to sell, and the
 * rows are the ones the 04:30 message is worked out from. Pure.
 */

/** A shop's day so far, in grams per product. */
export interface ShopToday {
  /** It sells today: the formula expects nothing of a shop on its day off. */
  sellsToday: boolean;
  /** It opens on the day bought for: only then does the formula add up its stock. */
  opensThen: boolean;
  /** Sold in the 7 days before today, and on how many of them it opened. */
  soldBefore: ReadonlyMap<string, number>;
  openDays: number;
  soldToday: ReadonlyMap<string, number>;
  /** What it has now; negative when it sold before its delivery was entered. */
  stock: ReadonlyMap<string, number>;
}

export interface OpenDay {
  date: string;
  /** The calendar events of `date` and of the days after it that its fiestas are looked for in. */
  events: readonly CalendarEventRow[];
  shops: readonly ShopToday[];
}

/** What one shop is still expected to sell before closing; nothing on a day it does not open. */
export function stillToSell(rows: readonly ForecastInputRow[], { date, events }: Pick<OpenDay, "date" | "events">, shop: ShopToday): Map<string, number> {
  if (!shop.sellsToday) return new Map();
  const own = rows.map((r) => ({ ...r, grams_sold_7d: shop.soldBefore.get(r.product_id) ?? 0, open_days_7d: shop.openDays }));
  return new Map(computeForecast(date, own, events).products.map((p) => [p.product_id, Math.max(0, p.expected_demand_grams - (shop.soldToday.get(p.product_id) ?? 0))]));
}

/** The same rows with the stock there will be at closing. `today` is null once the shops are closed. */
export function withClosingStock(rows: readonly ForecastInputRow[], today: OpenDay | null): readonly ForecastInputRow[] {
  if (today === null) return rows;
  const gone = new Map<string, number>();
  for (const shop of today.shops.filter((s) => s.opensThen)) {
    for (const [product, grams] of stillToSell(rows, today, shop)) {
      gone.set(product, (gone.get(product) ?? 0) + Math.min(Math.max(0, shop.stock.get(product) ?? 0), grams));
    }
  }
  return rows.map((r) => ({ ...r, current_stock_grams: Math.max(0, r.current_stock_grams - (gone.get(r.product_id) ?? 0)) }));
}
