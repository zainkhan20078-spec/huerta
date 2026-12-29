import type { Entry } from "@/lib/offline/outbox";
import type { QueuedSale } from "@/lib/offline/sale-store";
import type { StockRow } from "@/lib/stock";

/** What the server does not have yet, of this product in this shop. */
export interface Waiting {
  sales: readonly QueuedSale[];
  entries: readonly Entry[];
}

/**
 * The poll's stock row less the sales and the waste that are still on this tablet: what "¿Seguro?" compares
 * with. Refused ones count too, because the goods have left all the same. Never for a screen.
 */
export function lessWaiting(row: StockRow, { sales, entries }: Waiting): StockRow {
  const byUnit = "remaining_units" in row;
  const amountOf = (q: { grams?: number; units?: number }) => (byUnit ? q.units : q.grams) ?? 0;
  let gone = 0;
  for (const { request } of sales) {
    if (request.shop_id !== row.shop_id) continue;
    for (const item of request.items) if (item.product_id === row.product_id) gone += amountOf("grams_sold" in item ? { grams: item.grams_sold } : { units: item.units_sold });
  }
  for (const { event, state } of entries) {
    if (state === "delivered" || event.shop_id !== row.shop_id || event.kind !== "waste") continue;
    if (event.payload.product_id === row.product_id) gone += amountOf(event.payload);
  }
  return byUnit ? { ...row, remaining_units: row.remaining_units - gone } : { ...row, remaining_grams: row.remaining_grams - gone };
}
