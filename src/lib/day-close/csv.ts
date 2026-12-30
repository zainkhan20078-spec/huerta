import { buildCsv, csvEur, csvInt, csvQuantity, type CsvCell } from "@/lib/csv";
import { unitLabel, type Unit } from "@/lib/quantity";
import type { DayCloseProduct, DayCloseView, Figures } from "./types";
import { allProducts, hasActivity, isFiltered, knownOf, knownOfRows, maskFigures, otherKindWord, sumFigures, tableTotals, type Known, type Shown, type TableFilter } from "./view";

/**
 * The day-close download: one row per product shown on screen, each shop's columns and the
 * total side by side, and a TOTAL row. See src/lib/csv.ts for the format.
 */

/** Each scope's columns; movement kinds without a column of their own get one each. */
const columns = (otherKinds: readonly string[]) => [
  "Stock inicial",
  "Recibido",
  "Entrada por traspaso",
  "Salida por traspaso",
  "Vendido",
  "Merma",
  ...otherKinds.map((kind) => (kind === "count" ? otherKindWord(kind) : `Otro movimiento: ${otherKindWord(kind)}`)),
  "Stock final",
  "Diferencia",
  "Ventas (€)",
  "Margen (€)",
  "Cajas sin publicar",
];

/** Unknown figures stay empty, never 0. */
function cells(f: Figures, unit: Unit, otherKinds: readonly string[], crates: number, known: Known): CsvCell[] {
  const quantity = (amount: number, shown: Shown = "full") => (shown === "unknown" ? null : csvQuantity({ amount, unit }));
  const money = (cents: number) => (known.sales === "unknown" ? null : csvEur(cents));
  return [
    quantity(f.opening, known.opening),
    quantity(f.received),
    quantity(f.transferIn),
    quantity(f.transferOut),
    quantity(f.sold, known.sales),
    quantity(f.waste),
    // A difference of a count is a figure only where the whole sum is.
    ...otherKinds.map((kind) => quantity(f.other[kind] ?? 0, kind === "count" && [known.opening, known.sales, known.closing].includes("unknown") ? "unknown" : "full")),
    quantity(f.closing, known.closing),
    quantity(f.difference, known.sales),
    money(f.revenueCents),
    f.marginCents === null ? null : money(f.marginCents),
    csvInt(crates),
  ];
}


const crates = (p: DayCloseProduct, i: number) => p.unpublishedCrates[i] ?? 0;
const allCrates = (p: DayCloseProduct) => p.unpublishedCrates.reduce((acc, n) => acc + n, 0);

/** The shops holding a product whose stock is not current: their stock is not in the total. */
const unknownStock = (view: DayCloseView, p: DayCloseProduct) =>
  view.shops.filter((_, i) => hasActivity(p.shops[i]) && !(p.stock[i].opening && p.stock[i].closing)).map((s) => s.name);

export function dayCloseCsv(view: DayCloseView, rows: readonly DayCloseProduct[], filter: TableFilter): string {
  const kinds = view.otherKinds;
  // The total adds exactly the shops the screen's sum adds, and its head names the others.
  const counted = view.shops.flatMap((_, i) => (view.kilos.total !== null && !view.kilos.leftOut.includes(i) ? [i] : []));
  const left = view.shops.filter((s, i) => (counted.length > 0 ? !counted.includes(i) : !s.salesKnown)).map((s) => s.name);
  const scopes = [...view.shops.map((s) => s.name), left.length > 0 && left.length < view.shops.length ? `Total (sin ${left.join(", ")})` : "Total"];
  const header: CsvCell[] = [
    "Producto",
    "Categoría",
    "Unidad",
    ...scopes.flatMap((name) => columns(kinds).map((column) => `${name} · ${column}`)),
    "Tiendas sin stock conocido",
  ];
  /** One product's figures of the shops added up, what is known of them, and their crates. */
  const together = (p: DayCloseProduct): [Figures, Known, number] =>
    counted.length === 0
      ? [p.total, knownOf(view.shops, p, "all"), allCrates(p)]
      : [sumFigures(counted.map((i) => maskFigures(p.shops[i], { sales: true, ...p.stock[i] }))), { sales: "full", opening: "full", closing: "full" }, counted.reduce((acc, i) => acc + crates(p, i), 0)];
  const body = rows.map((p): CsvCell[] => {
    const [figures, known, boxes] = together(p);
    return [
      p.name,
      p.category,
      unitLabel(p.unit),
      ...p.shops.flatMap((f, i) => cells(f, p.unit, kinds, crates(p, i), knownOf(view.shops, p, i))),
      ...cells(figures, p.unit, kinds, boxes, known),
      unknownStock(view, p).join(", "),
    ];
  });
  // Every product is in the same unit; a second unit would need a TOTAL row of its own.
  const unit = rows[0]?.unit ?? "g";
  // Money without a product is in no row, only in the money of its shop: a scale's total with whatever was charged beside it, or
  // what the products typed in from a scale leave out. It is in the file of the weighed goods; packaged goods have one of their own.
  const rest = view.summary.shops.map((s, i) =>
    isFiltered(filter) || unit === "unit" || !s.moneyKnown ? 0 : s.revenueCents - allProducts(view).reduce((acc, p) => acc + (view.shops[i].salesKnown ? p.shops[i].revenueCents : 0), 0),
  );
  // The shops its head names. Where none has its sales by product nobody is left out, and there is only this money.
  const inTotal = (i: number) => (counted.length > 0 ? counted.includes(i) : view.shops[i].salesKnown || left.length === view.shops.length);
  const restOfTotal = rest.reduce((acc, cents, i) => acc + (inTotal(i) ? cents : 0), 0);
  const restOf = [...rest, restOfTotal];
  const onlyScale = rest.every((cents, i) => cents === 0 || view.summary.shops[i].paidCents === 0);
  const money = columns(kinds).indexOf("Ventas (€)");
  const restRow: CsvCell[][] = rest.every((cents) => cents === 0)
    ? []
    : [
        [
          onlyScale ? "Balanza, sin detalle por producto" : "Sin detalle por producto",
          null,
          null,
          ...scopes.flatMap((_, scope) => columns(kinds).map((_, column) => (column === money && restOf[scope] ? csvEur(restOf[scope]) : null))),
          null,
        ],
      ];
  // Totals as the table shows them (unfiltered, the margin is the nightly report's).
  const totalOfRows = (list: readonly number[]) => {
    const figures = list.map((i) => maskFigures(tableTotals(view, rows, { ...filter, scope: i }).figures, { sales: true, opening: true, closing: true }));
    return sumFigures(figures);
  };
  const [allFigures, allKnown, allBoxes]: [Figures, Known, number] =
    counted.length === 0 || counted.length === view.shops.length
      ? [tableTotals(view, rows, { ...filter, scope: "all" }).figures, knownOfRows(view.shops, rows, "all"), rows.reduce((acc, p) => acc + allCrates(p), 0)]
      : [totalOfRows(counted), { sales: "full", opening: "full", closing: "full" }, rows.reduce((acc, p) => acc + counted.reduce((n, i) => n + crates(p, i), 0), 0)];
  const allCells = cells(allFigures, unit, kinds, allBoxes, allKnown);
  if (restOfTotal !== 0) allCells[money] = csvEur(allFigures.revenueCents + restOfTotal);
  const total: CsvCell[] = [
    "TOTAL",
    null,
    unitLabel(unit),
    ...view.shops.flatMap((_, i) => {
      const figures = tableTotals(view, rows, { ...filter, scope: i }).figures;
      const known = knownOfRows(view.shops, rows, i);
      // Where the screen says "s/d" for a shop's stock, what is known of some of its products is not its total.
      const held = unit === "unit" ? view.units?.shops[i] : view.kilos.shops[i];
      const out = cells(figures, unit, kinds, rows.reduce((acc, p) => acc + crates(p, i), 0), held?.unknownStock ? { ...known, opening: "unknown", closing: "unknown" } : known);
      if (rest[i]) out[money] = csvEur(figures.revenueCents + rest[i]);
      return out;
    }),
    ...allCells,
    null,
  ];
  return buildCsv([header, ...body, ...restRow, total]);
}

/** e.g. "cierre-2026-12-28.csv", "…-filtrado.csv" when rows were left out. */
export function dayCloseFileName(day: string, filtered: boolean): string {
  return `cierre-${day}${filtered ? "-filtrado" : ""}.csv`;
}
