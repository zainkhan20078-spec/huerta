import type { DayCloseProduct, DayCloseShop, DayCloseView, Figures } from "./types";

/** The shops a "Total" leaves out: past days without sales data. */
export function leftOutOfTotals(shops: readonly DayCloseShop[]): string[] {
  return shops.filter((s) => !s.stockKnown).map((s) => s.name);
}

/** Search, filters, sorting and totals of the day-close table. Pure; runs in the browser. */

/** "all" or the index of a shop in DayCloseView.shops. */
export type Scope = "all" | number;

export const SORT_KEYS = ["revenue", "sold", "margin", "waste", "closing", "name"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDirection = "asc" | "desc";

export interface TableFilter {
  query: string;
  /** A category name, or "all". */
  category: string;
  onlyIssues: boolean;
  scope: Scope;
}

export const NO_FILTER: TableFilter = { query: "", category: "all", onlyIssues: false, scope: "all" };

export function figuresOf(product: DayCloseProduct, scope: Scope): Figures {
  return scope === "all" ? product.total : product.shops[scope];
}

/**
 * What of a scope's figures is known. An unknown figure is shown as "s/d" (empty in the CSV),
 * never as 0: `records` covers deliveries, transfers, waste and the opening stock.
 */
export interface Known {
  records: boolean;
  sales: boolean;
  stock: boolean;
}

export const NOTHING: Known = { records: false, sales: false, stock: false };

/** One shop's figures, or all shops' (which add up the shops whose stock is known). */
export function knownOf(shops: readonly DayCloseShop[], scope: Scope, product?: DayCloseProduct): Known {
  if (scope !== "all") return { records: true, sales: shops[scope].salesKnown, stock: shops[scope].stockKnown };
  if (product?.totalUnknown) return NOTHING;
  const counted = shops.some((s) => s.stockKnown);
  return { records: counted, sales: shops.some((s) => s.salesKnown), stock: counted };
}

/** Lower case without accents, so "limon" finds "Limón". */
export function searchText(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");
}

/** Anything to show: a movement, stock, money or a difference. */
export function hasActivity(f: Figures): boolean {
  const amounts = [f.opening, f.received, f.transferIn, f.transferOut, f.sold, f.waste, f.closing, f.difference, f.revenueCents, ...Object.values(f.other)];
  return amounts.some((n) => n !== 0);
}

/** An exception or a disagreement in this scope. */
export function hasIssue(product: DayCloseProduct, scope: Scope): boolean {
  const lists = [product.negative, product.highWaste, product.soldOut, product.offList];
  if (scope === "all") return lists.some((l) => l.length > 0) || product.gaps.length > 0 || product.total.difference !== 0 || product.shops.some((f) => f.difference !== 0);
  return lists.some((l) => l.includes(scope)) || product.gaps.some((g) => g.shopIndex === scope) || product.shops[scope].difference !== 0;
}

export function filterProducts(products: readonly DayCloseProduct[], filter: TableFilter): DayCloseProduct[] {
  const needle = searchText(filter.query.trim());
  return products.filter(
    (p) =>
      (filter.scope === "all" || hasActivity(p.shops[filter.scope]) || p.gaps.some((g) => g.shopIndex === filter.scope)) &&
      (filter.category === "all" || p.category === filter.category) &&
      (needle === "" || searchText(p.name).includes(needle)) &&
      (!filter.onlyIssues || hasIssue(p, filter.scope)),
  );
}

const SORT_VALUES: Record<Exclude<SortKey, "name">, (f: Figures) => number | null> = {
  revenue: (f) => f.revenueCents,
  sold: (f) => f.sold,
  margin: (f) => f.marginCents,
  waste: (f) => f.waste,
  closing: (f) => f.closing,
};

export function sortProducts(products: readonly DayCloseProduct[], scope: Scope, key: SortKey, direction: SortDirection): DayCloseProduct[] {
  const sign = direction === "asc" ? 1 : -1;
  const byName = (a: DayCloseProduct, b: DayCloseProduct) => a.name.localeCompare(b.name, "es");
  if (key === "name") return [...products].sort((a, b) => sign * byName(a, b));
  const value = SORT_VALUES[key];
  const read = (p: DayCloseProduct) => (scope === "all" && p.totalUnknown ? null : value(figuresOf(p, scope)));
  return [...products].sort((a, b) => {
    const x = read(a);
    const y = read(b);
    // Unknown figures (no sales data, no cost) go last in either direction.
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    return x !== y ? sign * (x - y) : byName(a, b);
  });
}

export function sumFigures(list: readonly Figures[]): Figures {
  const total: Figures = {
    opening: 0,
    received: 0,
    transferIn: 0,
    transferOut: 0,
    sold: 0,
    waste: 0,
    closing: 0,
    other: {},
    difference: 0,
    revenueCents: 0,
    marginCents: 0,
    linesWithoutCost: 0,
  };
  let margin = 0;
  let unknownMargin = false;
  let knownMargin = false;
  for (const f of list) {
    total.opening += f.opening;
    total.received += f.received;
    total.transferIn += f.transferIn;
    total.transferOut += f.transferOut;
    total.sold += f.sold;
    total.waste += f.waste;
    total.closing += f.closing;
    for (const [kind, amount] of Object.entries(f.other)) total.other[kind] = (total.other[kind] ?? 0) + amount;
    total.difference += f.difference;
    total.revenueCents += f.revenueCents;
    total.linesWithoutCost += f.linesWithoutCost;
    if (f.marginCents === null) unknownMargin = true;
    else {
      margin += f.marginCents;
      if (f.revenueCents !== 0) knownMargin = true;
    }
  }
  // Unknown only when nothing that was sold has a cost: a partial margin is still a figure.
  total.marginCents = unknownMargin && !knownMargin ? null : margin;
  return total;
}

export interface TableTotals {
  figures: Figures;
  /**
   * Set when the unfiltered margin (rounded once per shop, as in the nightly report) differs
   * from the sum of the rounded product rows: that sum, in cents.
   */
  rowMarginCents: number | null;
}

export function isFiltered(filter: TableFilter): boolean {
  return filter.query.trim() !== "" || filter.category !== "all" || filter.onlyIssues;
}

/** Totals of the rows shown. Unfiltered, the margin is the nightly report's own figure. */
export function tableTotals(view: DayCloseView, rows: readonly DayCloseProduct[], filter: TableFilter): TableTotals {
  const figures = sumFigures(rows.map((p) => figuresOf(p, filter.scope)));
  if (isFiltered(filter) || figures.marginCents === null) return { figures, rowMarginCents: null };
  const official = filter.scope === "all" ? view.summary.total.marginCents : view.summary.shops[filter.scope].marginCents;
  const rowSum = figures.marginCents;
  return { figures: { ...figures, marginCents: official }, rowMarginCents: rowSum === official ? null : rowSum };
}
