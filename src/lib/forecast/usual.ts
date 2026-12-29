import { roundHalfUp } from "@/lib/money";
import { pickFiesta, type CalendarEventRow, type ForecastInputRow } from "./advisor";

/**
 * The usual order of a weekday, from what was bought on the last four of them: the average of the
 * days a product was bought on, without the days whose fiestas changed its demand. Bought on fewer
 * than half of those days it is "de vez en cuando" and stays out of the order. Pure.
 */

export interface Usual {
  /** What stands in the order; null = only now and then. */
  crates: number | null;
  /** Of the days it was bought on. */
  average: number;
  bought: number;
  of: number;
}

export function usualOrders(
  /** What was bought, per product and day (buying_inputs().usual): a day without any row of a product is a day without it. */
  rows: ReadonlyArray<{ product_id: string; day: string; crates: number }>,
  products: ReadonlyArray<Pick<ForecastInputRow, "product_id" | "category_bracket">>,
  events: readonly CalendarEventRow[],
): Map<string, Usual> {
  // The market days: those on which anything was bought.
  const days = [...new Set(rows.map((r) => r.day))];
  const bought = new Map<string, Map<string, number>>();
  for (const r of rows) bought.set(r.product_id, (bought.get(r.product_id) ?? new Map()).set(r.day, r.crates));
  return new Map(
    products.flatMap((p): Array<[string, Usual]> => {
      const of = days.filter((d) => pickFiesta(d, events, p).event === null);
      const on = of.flatMap((d) => bought.get(p.product_id)?.get(d) ?? []).filter((c) => c > 0);
      if (on.length === 0) return [];
      const average = roundHalfUp(on.reduce((a, c) => a + c, 0) / on.length, 0);
      return [[p.product_id, { crates: on.length * 2 < of.length ? null : average, average, bought: on.length, of: of.length }]];
    }),
  );
}
