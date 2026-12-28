import { closesWeekly, isWeeklyClosure, type ShopClosingDays } from "@/lib/closing-days";
import type { OpenDay } from "@/lib/forecast/closing-stock";
import type { Shop } from "@/lib/shops";
import { addDays } from "@/lib/time";
import type { StripEvent } from "./counted-days";
import type { StockHistory } from "./stock-outs";

/** Grams per product of some days. */
function sold(days: StockHistory["days"]): Map<string, number> {
  const grams = new Map<string, number>();
  for (const d of days) grams.set(d.product_id, (grams.get(d.product_id) ?? 0) + d.sold_grams);
  return grams;
}

/**
 * Today in each shop, for the stock there will be at closing (withClosingStock). The days a shop
 * opened are counted as forecast_inputs() counts them, so the shops' expected demand adds up to
 * the formula's: no holiday, and no weekly day off unless it sold on it. Pure.
 */
export function openToday(about: {
  today: string;
  /** The day bought for. */
  day: string;
  shops: readonly Shop[];
  /** stock_history() from at least 7 days before today. */
  history: StockHistory;
  calendar: readonly StripEvent[];
  closingDays: readonly ShopClosingDays[];
}): OpenDay {
  const { today, day, history, calendar, closingDays } = about;
  const before = Array.from({ length: 7 }, (_, i) => addDays(today, i - 7));
  const holidays = new Set(calendar.filter((e) => e.shops_closed && !isWeeklyClosure(e.affected_product_ids)).map((e) => e.event_date));
  return {
    date: today,
    events: calendar,
    shops: about.shops.map(({ id }) => {
      const days = history.days.filter((d) => d.shop_id === id);
      const traded = new Set(days.filter((d) => d.sold_grams > 0).map((d) => d.day));
      return {
        sellsToday: !closesWeekly(closingDays, id, today),
        opensThen: !closesWeekly(closingDays, id, day),
        soldBefore: sold(days.filter((d) => d.day >= before[0] && d.day < today)),
        openDays: before.filter((d) => !holidays.has(d) && (!closesWeekly(closingDays, id, d) || traded.has(d))).length,
        soldToday: sold(days.filter((d) => d.day === today)),
        stock: new Map(history.current.filter((r) => r.shop_id === id).map((r) => [r.product_id, r.grams])),
      };
    }),
  };
}
