import { computeForecast, type CalendarEventRow, type ForecastProductRow } from "./advisor";
import type { ShopFacts } from "./shop-facts";

/**
 * What will be left when the shops close, for a list read while they are still selling. The list
 * for tomorrow subtracts the stock; in the morning that is the whole delivery, most of which will
 * be sold before tonight, and the list came out almost empty. So what is still to sell is taken
 * off first. In each shop, because what one has over does not serve another's customers:
 *
 *   still to sell = max(0, the shop's expected demand of today − what it has sold so far)
 *   will be gone  = min(what it has, still to sell)
 *
 * The expected demand is the formula's own, computeForecast for today over that shop's sales. Once
 * closed nothing is still to sell, and the order is the one of the 04:30 message. Pure.
 */

export interface Today {
  date: string;
  events: readonly CalendarEventRow[];
}

/** What one shop is still expected to sell today, in grams per product; nothing when it is not selling. */
export function stillToSell(products: readonly ForecastProductRow[], { date, events }: Today, shop: ShopFacts): Map<string, number> {
  if (!shop.selling) return new Map();
  // It is selling, so what closes today in the calendar did not close it.
  const inForce = events.filter((e) => e.event_date !== date || !e.shops_closed);
  const own = products.map((p) => ({ ...p, grams_sold_7d: shop.soldBefore.get(p.product_id) ?? 0, open_days_7d: shop.soldDays, current_stock_grams: 0 }));
  return new Map(computeForecast(date, own, inForce).products.map((p) => [p.product_id, Math.max(0, p.expected_demand_grams - (shop.soldToday.get(p.product_id) ?? 0))]));
}
