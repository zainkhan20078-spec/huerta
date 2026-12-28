import { computeForecast, type CalendarEventRow, type ForecastInputRow } from "./advisor";

/**
 * A step before computeForecast, for a list read while the shops are still selling. The list for
 * tomorrow subtracts the stock; in the morning that is the whole delivery, most of which will be
 * sold before tonight, and the list came out almost empty. So it subtracts what will be left:
 *
 *   still to sell    = max(0, today's expected demand − sold so far today)
 *   stock at closing = max(0, current stock − still to sell)
 *
 * Today's expected demand is the formula's own, computeForecast for today. While the day sells as
 * expected the list does not move; once closed nothing is still to sell, and the rows are the
 * ones the 04:30 message is worked out from. Pure.
 */

export interface OpenDay {
  date: string;
  /** forecast_inputs(date) and the calendar events of its window (loadForecastInputs). */
  rows: readonly ForecastInputRow[];
  events: readonly CalendarEventRow[];
  /** Grams sold so far that day, per product. */
  sold: ReadonlyMap<string, number>;
}

/** What each product is still expected to sell before closing; nothing on a day the shops are closed. */
export function stillToSell({ date, rows, events, sold }: OpenDay): Map<string, number> {
  return new Map(computeForecast(date, rows, events).products.map((p) => [p.product_id, Math.max(0, p.expected_demand_grams - (sold.get(p.product_id) ?? 0))]));
}

/** The same rows with the stock there will be at closing. `today` is null once the shops are closed. */
export function withClosingStock(rows: readonly ForecastInputRow[], today: OpenDay | null): readonly ForecastInputRow[] {
  if (today === null) return rows;
  const left = stillToSell(today);
  return rows.map((r) => ({ ...r, current_stock_grams: Math.max(0, r.current_stock_grams - (left.get(r.product_id) ?? 0)) }));
}
