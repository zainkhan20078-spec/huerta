import { buildCsv, csvFactor, csvInt, csvQuantity, type CsvCell } from "@/lib/csv";
import { unitLabel } from "@/lib/quantity";
import { SOURCE_LABELS, type PurchaseRow } from "./types";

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
  "Lo de siempre (tiendas sin ventas)",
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

/** `adjusted`: a shop takes a weekday off, so the 7-day sales are adjusted to the days open. */
export function purchaseCsv(rows: readonly PurchaseRow[], { adjusted = false }: { adjusted?: boolean } = {}): string {
  const header = adjusted ? HEADER.map((h) => (h === "Vendido 7 días" ? "Ventas 7 días (ajustadas a días abiertos)" : h)) : HEADER;
  const body = rows.map((r): CsvCell[] => {
    const quantity = (amount: number) => csvQuantity({ amount, unit: r.unit });
    return [
      r.name,
      r.category,
      unitLabel(r.unit),
      csvInt(r.crates),
      quantity(r.needed),
      quantity(r.crateSize),
      r.usualCrates === null ? null : csvInt(r.usualCrates),
      r.deltaCrates === null ? null : csvInt(r.deltaCrates),
      r.stockShown === "unknown" ? null : quantity(r.knownStock),
      quantity(r.stillToSell),
      quantity(r.usualPart),
      quantity(r.sold),
      csvInt(r.openDays),
      quantity(r.average),
      csvFactor(r.weekdayFactor),
      csvFactor(r.fiestaMultiplier),
      r.fiestaName ?? "",
      quantity(r.expected),
      SOURCE_LABELS[r.source],
      r.reasons.join(" · "),
      r.warnings.join(" · "),
    ];
  });
  return buildCsv([header, ...body]);
}

export function purchaseFileName(day: string, filtered: boolean): string {
  return `compra-${day}${filtered ? "-filtrado" : ""}.csv`;
}
