import { eur, figure, int, kg, NOTHING, signed, UNKNOWN } from "@/lib/admin/figures";
import { totalOf } from "@/lib/admin/shop-words";
import type { SumSign } from "@/lib/admin/sum";
import { roundHalfUp } from "@/lib/money";
import type { DayCloseProduct, DayCloseView, Figures, KiloSum } from "./types";
import { otherKindWord, sumFigures } from "./view";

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


function kiloRows(shops: readonly KiloSum[], total: KiloSum | null, unit: DayCloseProduct["unit"] = "g"): ShopTableRow[] {
  const kg_ = unit === "unit" ? int : kg;
  const quantity = (n: number | null) => figure(n, kg_);
  const stock = (n: number | null) => (n === null ? UNKNOWN : kg_(n));
  const transfers = (s: KiloSum) => (s.transferIn === 0 && s.transferOut === 0 ? NOTHING : signed(s.transferIn - s.transferOut, kg_));
  const all = total ?? unknownTotal(shops);
  const row = (label: string, sign: SumSign, text: (s: KiloSum) => string, result?: boolean): ShopTableRow => ({
    label,
    sign,
    cells: shops.map(text),
    total: text(all),
    ...(result ? { result } : {}),
  });
  const kinds = [...new Set(shops.flatMap((s) => Object.keys(s.other)))].filter((kind) => kind !== "count").sort();
  const counted = shops.some((s) => (s.other.count ?? 0) !== 0);
  /** Only where the whole sum is known: a shop on its scale sold what is gone, it did not lose it. */
  const count = (s: KiloSum) => (s.opening === null || s.sold === null || s.closing === null ? UNKNOWN : (s.other.count ?? 0) === 0 ? NOTHING : signed(s.other.count, kg_));
  return [
    row("Había", "", (s) => quantity(s.opening)),
    row("Entró", "+", (s) => quantity(s.received)),
    row("Traspasos", "±", transfers),
    ...kinds.map((kind) => row(`Otro: ${otherKindWord(kind)}`, "±", (s) => ((s.other[kind] ?? 0) === 0 ? NOTHING : signed(s.other[kind], kg_)))),
    row("Vendido", "−", (s) => quantity(s.sold)),
    row("Merma", "−", (s) => quantity(s.waste)),
    ...(counted ? [row("Recuento", "±", count)] : []),
    ...(shops.some((s) => s.difference !== 0) ? [row("No coincide", "±", (s) => (s.difference === 0 ? NOTHING : signed(s.difference, kg_)))] : []),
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
  const { shops, total: all } = view.summary;
  const missing = (i: number) => !shops[i].moneyKnown;
  const detail = (i: number) => view.shops[i].state !== "missing" && view.shops[i].state !== "total";
  /** A shop without data already has "s/d" everywhere: only one that gave its total and no more needs to be told apart. */
  const suffix = (included: (i: number) => boolean) => (names.every((_, i) => included(i) || missing(i)) ? "" : coverage(names.filter((_, i) => included(i)), names.length));
  const money = (label: string, sign: SumSign, cents: (s: (typeof shops)[number]) => number, result?: boolean, known: (s: (typeof shops)[number]) => boolean = (s) => s.moneyKnown): ShopTableRow => ({
    label,
    sign,
    cells: shops.map((s) => (known(s) ? figure(cents(s), eur) : UNKNOWN)),
    total: shops.some(known) ? figure(cents(all), eur) : UNKNOWN,
    ...(result ? { result } : {}),
  });
  const paid = (label: string, sign: SumSign, cents: (s: (typeof shops)[number]) => number) => money(label, sign, cents, false, (s) => s.splitKnown);
  const unpaid = (s: (typeof shops)[number]) => s.revenueCents - s.cashCents - s.cardCents - s.bizumCents - s.scaleCents;
  /** A margin over sales none of which has a cost is unknown, not zero. */
  const margin = (s: (typeof shops)[number]) => (s.marginPercent === null && s.revenueCents > 0 ? null : s.marginCents);
  const known = (text: (s: (typeof shops)[number]) => string, label: string, has: (i: number) => boolean = detail): ShopTableRow => ({
    label: `${label}${suffix(has)}`,
    sign: "",
    cells: shops.map((s, i) => (has(i) ? text(s) : UNKNOWN)),
    total: names.some((_, i) => has(i)) ? text(all) : UNKNOWN,
  });

  return [
    { head: "Kilos", totalHead: total((i) => counted.includes(i)), rows: kiloRows(view.kilos.shops, view.kilos.total) },
    {
      head: "Euros",
      totalHead: names.every((_, i) => missing(i)) ? total(() => true) : total((i) => !missing(i)),
      rows: [
        paid("Efectivo", "", (s) => s.cashCents),
        paid("Tarjeta", "+", (s) => s.cardCents),
        paid("Bizum", "+", (s) => s.bizumCents),
        // Only when a scale gave money that day.
        ...(all.scaleCents === 0 ? [] : [money("Balanza", "+", (s) => s.scaleCents)]),
        ...(view.checks.moneyGaps.length > 0
          ? [{ ...money("No coincide", "±", unpaid), cells: shops.map((s) => (!s.moneyKnown ? UNKNOWN : unpaid(s) === 0 ? NOTHING : signed(unpaid(s), eur))) }]
          : []),
        money("Ventas", "=", (s) => s.revenueCents, true),
        known((s) => figure(margin(s), eur), "Margen"),
        known((s) => (margin(s) === null ? UNKNOWN : s.marginPercent === null ? NOTHING : int(roundHalfUp(s.marginPercent, 0))), "Margen,\u00a0%"),
        known((s) => figure(s.tickets, int), "Tickets", (i) => detail(i) && shops[i].ticketsKnown),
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
  const soldKnown = (i: number) => view.shops[i].salesKnown;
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
      head: product.unit === "unit" ? "Unidades" : "Kilos",
      totalHead: totalOf((counted.length === 0 ? names.map((_, i) => i) : counted).map((i) => names[i]), names.length),
      rows: kiloRows(shops, counted.length === 0 ? null : asKilos(sumFigures(counted.map((i) => product.shops[i])), { opening: true, closing: true, sold: true }), product.unit),
    },
    { head: "Euros", totalHead: "", rows: [money("Ventas", (f) => f.revenueCents), money("Margen", (f) => f.marginCents)] },
  ];
}
