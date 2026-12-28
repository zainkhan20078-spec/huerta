import { buildCsv, csvEur, csvInt, csvQuantity, type CsvCell } from "@/lib/csv";
import { unitLabel, type Unit } from "@/lib/quantity";
import type { DayCloseProduct, DayCloseView, Figures } from "./types";
import { hasActivity, knownOf, knownOfRows, otherKindWord, tableTotals, type Known, type Shown, type TableFilter } from "./view";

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
  ...otherKinds.map((kind) => `Otro movimiento: ${otherKindWord(kind)}`),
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
    ...otherKinds.map((kind) => quantity(f.other[kind] ?? 0)),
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
  const left = view.shops.filter((s) => !s.salesKnown).map((s) => s.name);
  const scopes = [...view.shops.map((s) => s.name), left.length > 0 ? `Total (sin ${left.join(", ")})` : "Total"];
  const header: CsvCell[] = [
    "Producto",
    "Categoría",
    "Unidad",
    ...scopes.flatMap((name) => columns(kinds).map((column) => `${name} · ${column}`)),
    "Tiendas sin stock conocido",
  ];
  const body = rows.map((p): CsvCell[] => [
    p.name,
    p.category,
    unitLabel(p.unit),
    ...p.shops.flatMap((f, i) => cells(f, p.unit, kinds, crates(p, i), knownOf(view.shops, p, i))),
    ...cells(p.total, p.unit, kinds, allCrates(p), knownOf(view.shops, p, "all")),
    unknownStock(view, p).join(", "),
  ]);
  // Totals as the table shows them (unfiltered, the margin is the nightly report's). Every
  // product is in the same unit; a second unit would need a TOTAL row of its own.
  const unit = rows[0]?.unit ?? "g";
  const total: CsvCell[] = [
    "TOTAL",
    null,
    unitLabel(unit),
    ...view.shops.flatMap((_, i) =>
      cells(
        tableTotals(view, rows, { ...filter, scope: i }).figures,
        unit,
        kinds,
        rows.reduce((acc, p) => acc + crates(p, i), 0),
        knownOfRows(view.shops, rows, i),
      ),
    ),
    ...cells(
      tableTotals(view, rows, { ...filter, scope: "all" }).figures,
      unit,
      kinds,
      rows.reduce((acc, p) => acc + allCrates(p), 0),
      knownOfRows(view.shops, rows, "all"),
    ),
    null,
  ];
  return buildCsv([header, ...body, total]);
}

/** e.g. "cierre-2026-12-28.csv", "…-filtrado.csv" when rows were left out. */
export function dayCloseFileName(day: string, filtered: boolean): string {
  return `cierre-${day}${filtered ? "-filtrado" : ""}.csv`;
}
