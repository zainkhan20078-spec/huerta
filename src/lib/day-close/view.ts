import type { Coverage, DayCloseProduct, DayCloseShop, DayCloseView, Figures, StockKnowledge } from "./types";

/** Search, filters, sorting and totals of the day-close table. Pure; runs in the browser. */

/** Weighed products and those sold by unit. Their quantities are never added up. */
export const allProducts = (view: Pick<DayCloseView, "products" | "unitProducts">): DayCloseProduct[] => [...view.products, ...(view.unitProducts ?? [])];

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
 * What of a figure is known. Unknown is shown as "s/d" (empty in the CSV), never as 0;
 * "partial" is a total of stock that leaves out the shops whose stock is not current.
 * Deliveries, transfers and waste are records and always known.
 */
export type Shown = "full" | "partial" | "unknown";

export interface Known {
  sales: Shown;
  opening: Shown;
  closing: Shown;
}

const FULL_OR_NOT = (known: boolean): Shown => (known ? "full" : "unknown");
const FROM_COVERAGE: Record<Coverage, Shown> = { all: "full", partial: "partial", none: "unknown" };

/** One shop's figures of a product, or all shops'. */
export function knownOf(shops: readonly DayCloseShop[], product: DayCloseProduct, scope: Scope): Known {
  if (scope === "all") {
    return {
      sales: FULL_OR_NOT(shops.some((s) => s.salesKnown)),
      opening: FROM_COVERAGE[product.coverage.opening],
      closing: FROM_COVERAGE[product.coverage.closing],
    };
  }
  return {
    sales: FULL_OR_NOT(shops[scope].salesKnown),
    opening: FULL_OR_NOT(product.stock[scope].opening),
    closing: FULL_OR_NOT(product.stock[scope].closing),
  };
}

/** For the totals row of the products shown. */
export function knownOfRows(shops: readonly DayCloseShop[], rows: readonly DayCloseProduct[], scope: Scope): Known {
  const merge = (values: Shown[]): Shown =>
    values.every((v) => v === "full") ? "full" : values.every((v) => v === "unknown") ? "unknown" : "partial";
  const each = rows.map((p) => knownOf(shops, p, scope));
  return {
    sales: FULL_OR_NOT(scope === "all" ? shops.some((s) => s.salesKnown) : shops[scope].salesKnown),
    opening: merge(each.map((k) => k.opening)),
    closing: merge(each.map((k) => k.closing)),
  };
}

/** A shop's figures with what is unknown left out, for adding up. */
export function maskFigures(f: Figures, known: StockKnowledge & { sales: boolean }): Figures {
  return {
    ...f,
    opening: known.opening ? f.opening : 0,
    closing: known.closing ? f.closing : 0,
    // Beside a scale's total, what the tickets took of a product is not what the shop sold of it.
    ...(known.sales ? {} : { sold: 0, difference: 0, revenueCents: 0, marginCents: 0, linesWithoutCost: 0 }),
  };
}

/** Lower case without accents, so "limon" finds "Limón". */
export function searchText(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");
}

/** The word for a kind of movement without a row of its own. One that has no word here keeps its name in the database. */
export const otherKindWord = (kind: string): string => (kind === "count" ? "Recuento" : kind);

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
      // "verdura" finds the category, as the name does.
      (needle === "" || searchText(p.name).includes(needle) || searchText(p.category).startsWith(needle)) &&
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
  // Unknown stock sorts last, like an unknown margin.
  const stockUnknown = (p: DayCloseProduct) => key === "closing" && (scope === "all" ? p.coverage.closing === "none" : !p.stock[scope].closing);
  const read = (p: DayCloseProduct) => (stockUnknown(p) ? null : value(figuresOf(p, scope)));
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

/**
 * Totals of the rows shown. Unfiltered, the margin is the nightly report's own figure. That one holds packaged goods too, which
 * have a table of their own: theirs is the sum of their rows, and the weighed goods have the rest.
 */
export function tableTotals(view: DayCloseView, rows: readonly DayCloseProduct[], filter: TableFilter): TableTotals {
  const scope = filter.scope;
  const figures = sumFigures(
    rows.map((p) => (scope === "all" ? p.total : maskFigures(p.shops[scope], { sales: view.shops[scope].salesKnown, ...p.stock[scope] }))),
  );
  if (isFiltered(filter) || figures.marginCents === null || rows[0]?.unit === "unit") return { figures, rowMarginCents: null };
  const byUnit = sumFigures((view.unitProducts ?? []).map((p) => (scope === "all" ? p.total : maskFigures(p.shops[scope], { sales: view.shops[scope].salesKnown, ...p.stock[scope] }))));
  const official = (scope === "all" ? view.summary.total.marginCents : view.summary.shops[scope].marginCents) - (byUnit.marginCents ?? 0);
  const rowSum = figures.marginCents;
  return { figures: { ...figures, marginCents: official }, rowMarginCents: rowSum === official ? null : rowSum };
}
