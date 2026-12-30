import type { Product, ShopId } from "@/lib/contracts";
import { roundHalfUp } from "@/lib/money";
import { shownStock, type ShownStock } from "@/lib/stock";
import { stockRowOf, type CatalogState, type StockLevel } from "./catalog";

/** Stock of goods sold by unit, in words of cases. Never compared with grams. Pure and client-safe. */

/** 36 uds of cases of 12: 3 cases; one decimal, as crates. */
export function casesOf(units: number, unitsPerCase: number): number {
  return unitsPerCase > 0 ? roundHalfUp(units / unitsPerCase, 1) : 0;
}

/** out: none left. low: at or below the shop's minimum, or under one case where there is no minimum. */
export function unitLevel(units: number, product: Pick<Product, "min_units" | "units_per_case">): StockLevel {
  if (units <= 0) return "out";
  const low = product.min_units == null ? units < (product.units_per_case ?? 0) : units <= product.min_units;
  return low ? "low" : "ok";
}

export const soldByUnit = (product: Pick<Product, "sold_by">): boolean => product.sold_by === "unit";

/** As shownStockOf(), for goods sold by unit: one that is in no row yet has none, in units. */
export function shownUnitsOf(state: Pick<CatalogState, "inventory" | "units" | "notCurrent">, shopId: ShopId, productId: string): ShownStock {
  return shownStock(stockRowOf(state, shopId, productId) ?? { shop_id: shopId, product_id: productId, remaining_units: 0 });
}
