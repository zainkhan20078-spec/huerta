import type { SaleItemInput } from "@/lib/contracts";
import { lineTotal, offerTotal, type Offer } from "@/lib/money";

/** The lines of a ticket, weighed or by unit, as they travel to record_sale(). */

/** The offer a unit line was charged with, or null. */
export function offerOf(item: { offer_units?: number | null; offer_price?: number | null }): Offer | null {
  return item.offer_units == null || item.offer_price == null ? null : { units: item.offer_units, price: item.offer_price };
}

/** What one line costs: the same sum the server works out again when the ticket arrives. */
export function saleItemTotal(item: SaleItemInput): number {
  return "units_sold" in item ? offerTotal(item.units_sold, item.unit_price, offerOf(item)) : lineTotal(item.grams_sold, item.price_per_kg);
}
