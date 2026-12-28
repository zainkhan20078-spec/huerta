import { searchText } from "@/lib/day-close/view";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import type { PurchaseRow } from "./types";

/** The lists of the buying screen, by category, and its search. Pure; runs in the browser. */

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

/** By category in the shop's order; inside each, the biggest change first, as in the 04:30 message, then the most crates. */
export function purchaseGroups(rows: readonly PurchaseRow[], { list, query }: { list: PurchaseList; query: string }): PurchaseGroup[] {
  const needle = searchText(query.trim());
  // A search looks through every product, whatever the list.
  const shown = rows.filter((r) => (needle === "" ? IN_LIST[list](r) : searchText(r.name).includes(needle) || searchText(r.category).startsWith(needle)));
  const known = new Set<string>(CATEGORY_BRACKETS);
  return [...CATEGORY_BRACKETS, ...new Set(shown.map((r) => r.category).filter((c) => !known.has(c)))].flatMap((category) => {
    const group = shown
      .filter((r) => r.category === category)
      .sort((a, b) => b.magnitude - a.magnitude || b.crates - a.crates || a.name.localeCompare(b.name, "es"));
    return group.length === 0 ? [] : [{ category, crates: group.reduce((acc, r) => acc + r.crates, 0), rows: group }];
  });
}
