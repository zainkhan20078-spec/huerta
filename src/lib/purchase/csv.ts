import { shopsObject } from "@/lib/admin/shop-words";
import { buildCsv, csvEur, csvFactor, csvInt, csvQuantity, type CsvCell } from "@/lib/csv";
import { unitLabel } from "@/lib/quantity";
import { SOURCE_LABELS, type PurchaseRow, type PurchaseView } from "./types";

/** The buying list as a download, one row per product shown; see src/lib/csv.ts for the format. */

const HEADER = [
  "Producto",
  "Categoría",
  "Unidad",
  "Comprar (cajas)",
  "Falta",
  "Por caja",
  "Pedido habitual (cajas)",
  "Diferencia (cajas)",
  "Stock",
  "Por vender hoy",
  "Pedido habitual (tiendas sin ventas)",
  "Vendido 7 días",
  "Días abiertos",
  "Media diaria",
  "Factor del día",
  "Multiplicador de fiesta",
  "Fiesta",
  "Previsión",
  "Según",
  "Motivo",
  "Avisos",
];

const OWN_HEADER = ["Según Huerta (cajas)", "Puesto por ti"];
const MONEY_HEADER = ["Coste con IVA (€/kg)", "Fecha del coste", "Importe (€)"];

/** What a row rests on, by shop: the sales of some, the usual order of others. */
function basis(row: PurchaseRow, view: PurchaseView): string {
  if (row.own?.calculated === null) return "";
  if (view.gaps.nothingKnown) return "Pedido habitual";
  const counts = row.estimate?.counts.map((c) => c.shop) ?? [];
  const parts = [
    ...(view.counted.length > 0 ? [`Ventas de ${shopsObject(view.counted)}`] : []),
    ...(counts.length > 0 ? [`recuentos de ${shopsObject(counts)}`] : []),
    ...(row.usualPart > 0 ? [`pedido habitual de ${shopsObject(row.estimate?.usualShops ?? view.gaps.onUsual)}`] : []),
  ];
  return parts.join("; ");
}

/**
 * `adjusted`: a shop takes a weekday off, so the 7-day sales are adjusted to the days open.
 * `view`: the whole screen; with his order or its money on (view.order) their columns are added.
 */
export function purchaseCsv(rows: readonly PurchaseRow[], { adjusted = false, view }: { adjusted?: boolean; view?: PurchaseView } = {}): string {
  const order = view?.order;
  const sales = adjusted ? HEADER.map((h) => (h === "Vendido 7 días" ? "Ventas 7 días (ajustadas a días abiertos)" : h)) : HEADER;
  const header = order ? [...sales, ...(order.writing ? OWN_HEADER : []), ...(order.money ? MONEY_HEADER : [])] : sales;
  const body = rows.map((r): CsvCell[] => {
    const quantity = (amount: number) => csvQuantity({ amount, unit: r.unit });
    // Where no sale is known the columns of sales are empty, not 0.
    const noSales = r.source === "counts" || (order !== undefined && (view!.gaps.nothingKnown || r.own?.calculated === null));
    const noFigure = order !== undefined && r.own?.calculated === null;
    const sold = (cell: CsvCell) => (noSales ? null : cell);
    const calculated = (cell: CsvCell) => (noFigure ? null : cell);
    return [
      r.name,
      r.category,
      unitLabel(r.unit),
      noFigure && r.own?.mine === null ? null : csvInt(r.crates),
      calculated(quantity(r.needed)),
      quantity(r.crateSize),
      r.usualCrates === null ? null : csvInt(r.usualCrates),
      r.deltaCrates === null ? null : csvInt(r.deltaCrates),
      r.stockShown === "unknown" ? null : quantity(r.knownStock),
      calculated(quantity(r.stillToSell)),
      calculated(quantity(r.usualPart)),
      sold(quantity(r.sold)),
      sold(csvInt(r.openDays)),
      sold(quantity(r.average)),
      calculated(csvFactor(r.weekdayFactor)),
      calculated(csvFactor(r.fiestaMultiplier)),
      r.fiestaName ?? "",
      calculated(quantity(r.expected)),
      order ? basis(r, view!) : SOURCE_LABELS[r.source],
      r.reasons.join(" · "),
      [...r.warnings, ...(r.kept ? [r.kept] : [])].join(" · "),
      ...(order?.writing ? [r.own?.calculated == null ? null : csvInt(r.own.calculated), r.own?.mine == null ? "No" : "Sí"] : []),
      ...(order?.money
        ? [r.own?.costPerUnit == null ? null : csvEur(r.own.costPerUnit * 100), r.own?.costPerUnit == null ? null : (r.own.lastBought?.day ?? null), r.own?.cents == null ? null : csvEur(r.own.cents)]
        : []),
    ];
  });
  return buildCsv([header, ...body]);
}

export function purchaseFileName(day: string, filtered: boolean): string {
  return `compra-${day}${filtered ? "-filtrado" : ""}.csv`;
}
