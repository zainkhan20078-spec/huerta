import { eur, figure, int, kg, NOTHING, signed, UNKNOWN } from "@/lib/admin/figures";
import { totalOf } from "@/lib/admin/shop-words";
import type { SumSign } from "@/lib/admin/sum";
import { roundHalfUp } from "@/lib/money";
import type { DayCloseProduct, DayCloseView, Figures, KiloSum } from "./types";
import { sumFigures } from "./view";

/**
 * "Por tienda": the day's two sums with one column per shop and one for the shops together. The
 * same table shows one product's day when its row is opened. Texts are ready to print.
 */

export interface ShopTableRow {
  label: string;
  sign: SumSign;
  /** One per shop, in the order of the heads. */
  cells: string[];
  total: string;
  /** The result of the sum: a line above it, and bold. */
  result?: boolean;
}

export interface ShopTableGroup {
  head: string;
  /** Head of the last column: which shops it adds up. */
  totalHead: string;
  rows: ShopTableRow[];
}

const quantity = (grams: number | null) => figure(grams, kg);
/** Stock is a number even at zero: nothing left is a fact, not something that did not happen. */
const stock = (grams: number | null) => (grams === null ? UNKNOWN : kg(grams));
const transfers = (s: KiloSum) => (s.transferIn === 0 && s.transferOut === 0 ? NOTHING : signed(s.transferIn - s.transferOut, kg));

function kiloRows(shops: readonly KiloSum[], total: KiloSum | null): ShopTableRow[] {
  const all = total ?? unknownTotal(shops);
  const row = (label: string, sign: SumSign, text: (s: KiloSum) => string, result?: boolean): ShopTableRow => ({
    label,
    sign,
    cells: shops.map(text),
    total: text(all),
    ...(result ? { result } : {}),
  });
  const kinds = [...new Set(shops.flatMap((s) => Object.keys(s.other)))].sort();
  return [
    row("Había", "", (s) => quantity(s.opening)),
    row("Entró", "+", (s) => quantity(s.received)),
    row("Traspasos", "±", transfers),
    ...kinds.map((kind) => row(`Otro: ${kind}`, "±", (s) => ((s.other[kind] ?? 0) === 0 ? NOTHING : signed(s.other[kind], kg)))),
    row("Vendido", "−", (s) => quantity(s.sold)),
    row("Merma", "−", (s) => quantity(s.waste)),
    ...(shops.some((s) => s.difference !== 0) ? [row("No coincide", "±", (s) => (s.difference === 0 ? NOTHING : signed(s.difference, kg)))] : []),
    // What is left cannot be known without what was sold.
    row("Queda", "=", (s) => stock(s.sold === null ? null : s.closing), true),
  ];
}

/** No shop adds up: the records added up, the rest unknown. */
function unknownTotal(shops: readonly KiloSum[]): KiloSum {
  const add = (pick: (s: KiloSum) => number) => shops.reduce((acc, s) => acc + pick(s), 0);
  return {
    opening: null,
    received: add((s) => s.received),
    transferIn: add((s) => s.transferIn),
    transferOut: add((s) => s.transferOut),
    sold: null,
    waste: add((s) => s.waste),
    other: {},
    closing: null,
    difference: 0,
    unknownStock: 0,
  };
}

/** After a label, the shops its figures cover: " (1 y 2)". Nothing when they are all, or when there are none and each says so. */
function coverage(covered: readonly string[], all: number): string {
  return covered.length === 0 || covered.length === all ? "" : ` (${totalOf(covered, all)})`;
}

export function dayShopTable(view: DayCloseView): ShopTableGroup[] {
  const names = view.shops.map((s) => s.name);
  const total = (included: (i: number) => boolean) => totalOf(names.filter((_, i) => included(i)), names.length);
  const counted = view.kilos.total === null ? names.map((_, i) => i) : names.flatMap((_, i) => (view.kilos.leftOut.includes(i) ? [] : [i]));

  // A shop that gave only its total has its money and nothing else; one without data has nothing.
  const missing = (i: number) => view.shops[i].state === "missing" && !view.openDay;
  const detail = (i: number) => !missing(i) && view.shops[i].state !== "total";
  const { shops, total: all } = view.summary;
  /** A shop without data already has "s/d" everywhere: only one that gave its total and no more needs to be told apart. */
  const suffix = (included: (i: number) => boolean) => (names.every((_, i) => included(i) || missing(i)) ? "" : coverage(names.filter((_, i) => included(i)), names.length));
  const money = (label: string, sign: SumSign, cents: (s: (typeof shops)[number]) => number, result?: boolean): ShopTableRow => ({
    label,
    sign,
    cells: shops.map((s, i) => (missing(i) ? UNKNOWN : figure(cents(s), eur))),
    total: names.every((_, i) => missing(i)) ? UNKNOWN : figure(cents(all), eur),
    ...(result ? { result } : {}),
  });
  /** A margin over sales none of which has a cost is unknown, not zero. */
  const margin = (s: (typeof shops)[number]) => (s.marginPercent === null && s.revenueCents > 0 ? null : s.marginCents);
  const known = (text: (s: (typeof shops)[number]) => string, label: string): ShopTableRow => ({
    label: `${label}${suffix(detail)}`,
    sign: "",
    cells: shops.map((s, i) => (detail(i) ? text(s) : UNKNOWN)),
    total: names.some((_, i) => detail(i)) ? text(all) : UNKNOWN,
  });

  return [
    { head: "Kilos", totalHead: total((i) => counted.includes(i)), rows: kiloRows(view.kilos.shops, view.kilos.total) },
    {
      head: "Euros",
      totalHead: names.every((_, i) => missing(i)) ? total(() => true) : total((i) => !missing(i)),
      rows: [
        money("Efectivo", "", (s) => s.cashCents),
        money("Tarjeta", "+", (s) => s.cardCents),
        money("Bizum", "+", (s) => s.bizumCents),
        ...(view.checks.moneyGaps.length > 0
          ? [
              {
                ...money("No coincide", "±", (s) => s.revenueCents - s.cashCents - s.cardCents - s.bizumCents),
                cells: shops.map((s, i) => {
                  const cents = s.revenueCents - s.cashCents - s.cardCents - s.bizumCents;
                  return missing(i) ? UNKNOWN : cents === 0 ? NOTHING : signed(cents, eur);
                }),
              },
            ]
          : []),
        money("Ventas", "=", (s) => s.revenueCents, true),
        known((s) => figure(margin(s), eur), "Margen"),
        known((s) => (margin(s) === null ? UNKNOWN : s.marginPercent === null ? NOTHING : int(roundHalfUp(s.marginPercent, 0))), "Margen,\u00a0%"),
        known((s) => figure(s.tickets, int), "Tickets"),
      ],
    },
  ];
}

const asKilos = (f: Figures, known: { opening: boolean; closing: boolean; sold: boolean }): KiloSum => ({
  opening: known.opening ? f.opening : null,
  received: f.received,
  transferIn: f.transferIn,
  transferOut: f.transferOut,
  sold: known.sold ? f.sold : null,
  waste: f.waste,
  other: f.other,
  closing: known.closing ? f.closing : null,
  difference: known.sold ? f.difference : 0,
  unknownStock: 0,
});

/** One product's day, shop by shop, with what it took and earned. */
export function productShopTable(view: DayCloseView, product: DayCloseProduct): ShopTableGroup[] {
  const names = view.shops.map((s) => s.name);
  const soldKnown = (i: number) => view.shops[i].salesKnown || (view.openDay && product.stock[i].closing);
  const counted = names.flatMap((_, i) => (soldKnown(i) && product.stock[i].opening && product.stock[i].closing ? [i] : []));
  const shops = product.shops.map((f, i) => asKilos(f, { ...product.stock[i], sold: soldKnown(i) }));
  const selling = names.flatMap((_, i) => (soldKnown(i) ? [i] : []));
  const money = (label: string, cents: (f: Figures) => number | null): ShopTableRow => ({
    label: `${label}${coverage(selling.map((i) => names[i]), names.length)}`,
    sign: "",
    cells: product.shops.map((f, i) => (soldKnown(i) ? figure(cents(f), eur) : UNKNOWN)),
    total: selling.length === 0 ? UNKNOWN : figure(cents(product.total), eur),
  });
  return [
    {
      head: "Kilos",
      totalHead: totalOf((counted.length === 0 ? names.map((_, i) => i) : counted).map((i) => names[i]), names.length),
      rows: kiloRows(shops, counted.length === 0 ? null : asKilos(sumFigures(counted.map((i) => product.shops[i])), { opening: true, closing: true, sold: true })),
    },
    { head: "Euros", totalHead: "", rows: [money("Ventas", (f) => f.revenueCents), money("Margen", (f) => f.marginCents)] },
  ];
}
