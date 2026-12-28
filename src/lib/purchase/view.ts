import { searchText } from "@/lib/day-close/view";
import type { PurchaseRow } from "./types";

/** Search, filters and sorting of the buying list. Pure; runs in the browser. */

export const PURCHASE_SORTS = [
  { value: "change", label: "Cambios" },
  { value: "crates", label: "Cajas" },
  { value: "stock", label: "Stock" },
  { value: "name", label: "Nombre" },
] as const;
export type PurchaseSort = (typeof PURCHASE_SORTS)[number]["value"];

export interface PurchaseFilter {
  query: string;
  category: string;
  onlyToBuy: boolean;
}

export function filterPurchase(rows: readonly PurchaseRow[], filter: PurchaseFilter): PurchaseRow[] {
  const needle = searchText(filter.query.trim());
  return rows.filter(
    (r) => (filter.category === "all" || r.category === filter.category) && (needle === "" || searchText(r.name).includes(needle)) && (!filter.onlyToBuy || r.crates > 0),
  );
}

const byName = (a: PurchaseRow, b: PurchaseRow) => a.name.localeCompare(b.name, "es");

const COMPARE: Record<PurchaseSort, (a: PurchaseRow, b: PurchaseRow) => number> = {
  // Biggest changes first, as the 04:30 message orders its alerts.
  change: (a, b) => b.magnitude - a.magnitude || byName(a, b),
  crates: (a, b) => b.crates - a.crates || byName(a, b),
  // Lowest known stock first; unknown stock last.
  stock: (a, b) => Number(a.stockShown === "unknown") - Number(b.stockShown === "unknown") || a.knownStock - b.knownStock || byName(a, b),
  name: byName,
};

export function sortPurchase(rows: readonly PurchaseRow[], sort: PurchaseSort): PurchaseRow[] {
  return [...rows].sort(COMPARE[sort]);
}
