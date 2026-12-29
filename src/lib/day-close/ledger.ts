import { crates, eur, figure, int, kg, NOTHING, signed, UNKNOWN } from "@/lib/admin/figures";
import { shortTotalOf, totalOf } from "@/lib/admin/shop-words";
import { signedTerm, type SumTerm } from "@/lib/admin/sum";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import { SOURCE_TEXT } from "./review";
import type { DayCloseProduct, DayCloseView, Figures } from "./types";
import { knownOf, maskFigures, sumFigures, type Scope, type SortDirection, type SortKey } from "./view";

/**
 * "Por producto": the ledger of the day. One row per product, by category with subtotals, or as
 * one list when a column is sorted. Every total is the sum of the rows under it, and unfiltered
 * the sum on the slate. Texts are ready to print.
 */

export type LedgerColumn = "opening" | "received" | "transfers" | "sold" | "waste" | "closing" | "crates" | "revenue" | `shop:${number}`;

export interface LedgerRow {
  product: DayCloseProduct;
  cells: Partial<Record<LedgerColumn, string>>;
  /** What is wrong with it in a shop, in red beside the name: "Tienda 2: −1,350", "Tienda 1: no coincide". */
  problems: string[];
}

export interface LedgerSection {
  category: string | null;
  totals: LedgerRow["cells"];
  rows: LedgerRow[];
}

/** The quantities of a product as it is counted: kilos, or whole units. */
const quantityOf = (unit: DayCloseProduct["unit"] | undefined): ((amount: number) => string) => (unit === "unit" ? int : kg);

export interface Ledger {
  columns: LedgerColumn[];
  /** What the quantities are in, for the head: "en kilos". */
  per: "kilos" | "unidades";
  /** Head of "Vendido" added up: "Total", or the shops it covers. */
  soldHead: string;
  totals: LedgerRow["cells"];
  sections: LedgerSection[];
}

/** The shops whose day adds up, as on the slate; every shop when none does. */
export function countedShops(view: DayCloseView): number[] {
  const all = view.shops.map((_, i) => i);
  return view.kilos.total === null ? all : all.filter((i) => !view.kilos.leftOut.includes(i));
}

/** "Las 3 tiendas", or which ones: "Tiendas 1 y 2". */
export function scopeLabel(view: DayCloseView): { short: string; long: string } {
  const names = view.shops.map((s) => s.name);
  const counted = countedShops(view).map((i) => names[i]);
  const short = totalOf(counted, names.length);
  const everyShop = counted.length === names.length && names.length > 1;
  return { short, long: everyShop ? `${short} tiendas` : /^\d/.test(short) ? `Tiendas ${short}` : short };
}

interface Counted {
  figures: Figures;
  opening: boolean;
  closing: boolean;
  sales: boolean;
}

/** One product in the chosen shop, or in the shops counted together. */
function countedFigures(view: DayCloseView, product: DayCloseProduct, scope: Scope, shops: readonly number[]): Counted {
  // Today, a shop without a sale has sold nothing yet.
  const sold = (i: number) => view.shops[i].salesKnown;
  if (scope !== "all") return { figures: product.shops[scope], ...product.stock[scope], sales: sold(scope) };
  if (view.kilos.total !== null) {
    return { figures: sumFigures(shops.map((i) => maskFigures(product.shops[i], { ...product.stock[i], sales: sold(i) }))), opening: true, closing: true, sales: true };
  }
  const known = knownOf(view.shops, product, "all");
  return { figures: product.total, opening: known.opening === "full", closing: known.closing === "full", sales: known.sales === "full" };
}

function cellsOf(c: Counted, crateSize: number | null, kg: (amount: number) => string): LedgerRow["cells"] {
  const { figures: f } = c;
  const left = crateSize !== null && crateSize > 0 && c.closing ? f.closing / crateSize : 0;
  return {
    opening: figure(c.opening ? f.opening : null, kg),
    received: figure(f.received, kg),
    transfers: f.transferIn === 0 && f.transferOut === 0 ? NOTHING : signed(f.transferIn - f.transferOut, kg),
    sold: figure(c.sales ? f.sold : null, kg),
    waste: figure(f.waste, kg),
    closing: c.closing ? kg(f.closing) : UNKNOWN,
    crates: crateSize === null ? "" : !c.closing ? UNKNOWN : left < 0.05 ? NOTHING : crates(left),
    revenue: figure(c.sales ? f.revenueCents : null, eur),
  };
}

const COLUMNS_ALL: readonly LedgerColumn[] = ["sold", "waste", "closing", "crates", "revenue"];
/** Transfers between the shops counted cancel out; with a shop left out they do not, and the row needs them to add up. */
const needsTransfers = (view: DayCloseView) => view.kilos.total !== null && view.kilos.total.transferIn !== view.kilos.total.transferOut;
const COLUMNS_SHOP: readonly LedgerColumn[] = ["opening", "received", "transfers", "sold", "waste", "closing", "crates", "revenue"];

export function buildLedger(view: DayCloseView, rows: readonly DayCloseProduct[], scope: Scope, sorted: boolean): Ledger {
  const shops = countedShops(view);
  const perShop = scope === "all" ? view.shops.map((_, i) => i) : [];
  const soldBy = (i: number) => view.shops[i].salesKnown;
  const byUnit = rows.some((p) => p.unit === "unit");
  const quantity = quantityOf(byUnit ? "unit" : "g");

  /** What each shop sold; a shop without sales per product says "s/d" once, in the totals. */
  const shopCells = (sold: (i: number) => number, isTotal: boolean): LedgerRow["cells"] =>
    Object.fromEntries(perShop.map((i) => [`shop:${i}`, soldBy(i) ? figure(sold(i), quantity) : isTotal ? UNKNOWN : ""]));

  const totalsOf = (list: readonly DayCloseProduct[]): LedgerRow["cells"] => {
    const each = list.map((p) => countedFigures(view, p, scope, shops));
    return {
      ...cellsOf(
        { figures: sumFigures(each.map((c) => c.figures)), opening: each.every((c) => c.opening), closing: each.every((c) => c.closing), sales: each.every((c) => c.sales) },
        null,
        quantity,
      ),
      ...shopCells((i) => list.reduce((acc, p) => acc + p.shops[i].sold, 0), true),
    };
  };

  const rowOf = (product: DayCloseProduct): LedgerRow => {
    const inScope = scope === "all" ? view.shops.map((_, i) => i) : [scope];
    const differs = (i: number) => product.gaps.some((g) => g.shopIndex === i) || (view.shops[i].salesKnown && product.shops[i].difference !== 0);
    return {
      product,
      cells: { ...cellsOf(countedFigures(view, product, scope, shops), product.crateSize, quantity), ...shopCells((i) => product.shops[i].sold, false) },
      problems: [
        // In one shop's own ledger "Queda" already says it.
        ...(scope === "all" ? inScope.filter((i) => product.negative.includes(i)).map((i) => `${view.shops[i].name}: ${quantity(product.shops[i].closing)}`) : []),
        ...inScope.filter(differs).map((i) => `${view.shops[i].name}: no coincide`),
      ],
    };
  };

  const section = (category: string | null, list: readonly DayCloseProduct[]): LedgerSection => ({ category, totals: totalsOf(list), rows: list.map(rowOf) });
  const known = new Set<string>(CATEGORY_BRACKETS);
  const categories = [...CATEGORY_BRACKETS, ...new Set(rows.map((p) => p.category).filter((c) => !known.has(c)))];
  const sections = sorted
    ? [section(null, rows)]
    : categories.flatMap((category) => {
        const list = rows.filter((p) => p.category === category).sort((a, b) => a.name.localeCompare(b.name, "es"));
        return list.length === 0 ? [] : [section(category, list)];
      });

  const columns: LedgerColumn[] = scope === "all" ? ["opening", "received", ...(needsTransfers(view) ? (["transfers"] as const) : []), ...perShop.map((i): LedgerColumn => `shop:${i}`), ...COLUMNS_ALL] : [...COLUMNS_SHOP];
  return {
    per: byUnit ? "unidades" : "kilos",
    // Goods by unit have no column in cases.
    columns: byUnit ? columns.filter((c) => c !== "crates") : columns,
    soldHead: shops.length === view.shops.length ? "Total" : shortTotalOf(shops.map((i) => view.shops[i].name), view.shops.length),
    totals: totalsOf(rows),
    sections,
  };
}

/** One product's own sum, down the page, for the chosen shop or the shops counted; then what it took and earned. */
export function productSum(view: DayCloseView, product: DayCloseProduct, scope: Scope): { terms: SumTerm[]; closing: string; revenue: string; margin: string } {
  const shops = countedShops(view);
  const counted = countedFigures(view, product, scope, shops);
  const { figures: f } = counted;
  const kg = quantityOf(product.unit);
  const transfers = f.transferIn - f.transferOut;
  const { count = 0, ...others } = f.other;
  const other = Object.values(others).reduce((acc, n) => acc + n, 0);
  const whole = counted.opening && counted.sales && counted.closing;
  const sold: SumTerm[] =
    scope === "all"
      ? shops.map((i) => ({ label: `Vendido en ${view.shops[i].name}`, sign: "−", value: figure(view.shops[i].salesKnown ? product.shops[i].sold : null, kg) }))
      : [{ label: "Vendido", sign: "−", value: figure(counted.sales ? f.sold : null, kg) }];
  return {
    terms: [
      { label: "Había", sign: "", value: figure(counted.opening ? f.opening : null, kg) },
      { label: "Entró", sign: "+", value: figure(f.received, kg) },
      ...(transfers === 0 ? [] : [signedTerm("Traspasos", transfers, kg)]),
      ...(other === 0 ? [] : [signedTerm("Otros", other, kg)]),
      ...sold,
      { label: "Merma", sign: "−", value: figure(f.waste, kg) },
      ...(count === 0 ? [] : [whole ? signedTerm("Recuento", count, kg) : { label: "Recuento", sign: "±" as const, value: UNKNOWN }]),
      ...(counted.sales && f.difference !== 0 ? [signedTerm("No coincide", f.difference, kg)] : []),
    ],
    closing: counted.closing ? kg(f.closing) : UNKNOWN,
    revenue: figure(counted.sales ? f.revenueCents : null, eur),
    margin: figure(counted.sales ? f.marginCents : null, eur),
  };
}

/** What a product's figures cannot say: records that disagree, crates not published, sales without a cost. */
export function productNotes(view: DayCloseView, product: DayCloseProduct): string[] {
  const kg = quantityOf(product.unit);
  const out = product.gaps.map((g) => `${view.shops[g.shopIndex].name}: ${SOURCE_TEXT[g.source].record}, ${kg(g.records)}; ${SOURCE_TEXT[g.source].ledger}, ${kg(g.ledger)}.`);
  product.unpublishedCrates.forEach((n, i) => {
    if (n > 0) out.push(`${view.shops[i].name}: ${formatCount(n, CRATE_WORDS)} sin publicar. No ${n === 1 ? "cuenta" : "cuentan"} como stock.`);
  });
  if (product.total.linesWithoutCost > 0) out.push(`El margen no cuenta ${formatCount(product.total.linesWithoutCost, { one: "línea sin coste", other: "líneas sin coste" })}.`);
  return out;
}

/** Which way a column sorts first: what sold, earned or was thrown away most; the lowest stock. */
export const FIRST_DIRECTION: Record<Exclude<SortKey, "name">, SortDirection> = { revenue: "desc", sold: "desc", margin: "desc", waste: "desc", closing: "asc" };

/** The columns a head can sort, and by what. */
export const SORT_OF_COLUMN: Partial<Record<LedgerColumn, Exclude<SortKey, "name">>> = { sold: "sold", waste: "waste", closing: "closing", revenue: "revenue" };

/** "Frutos Secos" as the screens write it. */
export function categoryLabel(category: string): string {
  return category.charAt(0) + category.slice(1).toLocaleLowerCase("es");
}
