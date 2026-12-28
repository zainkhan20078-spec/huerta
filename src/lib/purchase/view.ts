import { searchText } from "@/lib/day-close/view";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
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

/** Which products are shown: the order (with the usual ones not needed today), what changes, or all. */
export type PurchaseList = "order" | "changes" | "all";

const IN_LIST: Record<PurchaseList, (r: PurchaseRow) => boolean> = {
  order: (r) => r.crates > 0 || (r.usualCrates ?? 0) > 0,
  changes: (r) => r.deltaCrates !== null && r.deltaCrates !== 0,
  all: () => true,
};

export function countOf(rows: readonly PurchaseRow[], list: PurchaseList): number {
  return rows.filter(IN_LIST[list]).length;
}

export interface PurchaseGroup {
  category: string;
  crates: number;
  rows: PurchaseRow[];
}

/** By category in the shop's order; inside each, the biggest change first, then the most crates. */
export function purchaseGroups(rows: readonly PurchaseRow[], { list, query }: { list: PurchaseList; query: string }): PurchaseGroup[] {
  const needle = searchText(query.trim());
  // A search looks through every product, whatever the list.
  const shown = rows.filter((r) => (needle === "" ? IN_LIST[list](r) : searchText(r.name).includes(needle) || searchText(r.category).startsWith(needle)));
  const known = new Set<string>(CATEGORY_BRACKETS);
  return [...CATEGORY_BRACKETS, ...new Set(shown.map((r) => r.category).filter((c) => !known.has(c)))].flatMap((category) => {
    const group = shown
      .filter((r) => r.category === category)
      .sort((a, b) => Math.abs(b.deltaCrates ?? 0) - Math.abs(a.deltaCrates ?? 0) || b.crates - a.crates || byName(a, b));
    return group.length === 0 ? [] : [{ category, crates: group.reduce((acc, r) => acc + r.crates, 0), rows: group }];
  });
}

export function sortPurchase(rows: readonly PurchaseRow[], sort: PurchaseSort): PurchaseRow[] {
  return [...rows].sort(COMPARE[sort]);
}
