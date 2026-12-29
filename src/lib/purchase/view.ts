import { searchText } from "@/lib/day-close/view";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import type { PurchaseRow } from "./types";

/** The lists of the buying screen, by category, and its search. Pure; runs in the browser. */

/** Which products are shown: what there is to buy, what changes (the usual ones not needed this time among them), or all. */
export type PurchaseList = "order" | "changes" | "all" | "review";

const IN_LIST: Record<PurchaseList, (r: PurchaseRow) => boolean> = {
  // A line he set to 0 stays on the list, showing 0.
  order: (r) => r.crates > 0 || (r.listed ?? false) || (r.own?.listed ?? false),
  changes: (r) => r.deltaCrates !== null && r.deltaCrates !== 0,
  all: () => true,
  review: (r) => r.own?.marked ?? false,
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
      // By the calculation, not by his number: rows never move while he edits.
      .sort((a, b) => b.magnitude - a.magnitude || (b.own?.calculated ?? b.crates) - (a.own?.calculated ?? a.crates) || a.name.localeCompare(b.name, "es"));
    return group.length === 0 ? [] : [{ category, crates: group.reduce((acc, r) => acc + r.crates, 0), rows: group }];
  });
}
