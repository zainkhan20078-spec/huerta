import { z } from "zod";
import type { InventoryRow, UnitInventoryRow } from "@/lib/contracts";
import { CRATE_WORDS, formatCrates, roundHalfUp } from "@/lib/money";
import { formatQuantity, type Quantity, type Unit } from "@/lib/quantity";
import { DbInt } from "@/lib/supabase/values";
import { addDays, formatDateMadrid, madridToday } from "@/lib/time";

/**
 * What a person sees as the stock of a product in a shop. The database decides whether stock is
 * current (private.stock_basis); this only turns its answer into words, so the tablets, the
 * owner's screens and the messages say the same. Client-safe.
 *
 *   const shown = shownStock(row);
 *   stockLabel(shown, product.default_crate_weight_grams)   // "contado ayer: 2,5 cajas"
 */

export type ShownStock =
  /** It is known: show the quantity. */
  | { kind: "current"; quantity: Quantity }
  /** Goods may have left without a record since: show the last count and its date, never the ledger sum. */
  | { kind: "counted"; quantity: Quantity; at: string; arrivedSince: boolean }
  /** Never counted, and not known: "sin datos". Never 0. */
  | { kind: "unknown" };

/** A row of the tills' stock (inventory_snapshot). */
export type StockRow = InventoryRow | UnitInventoryRow;

/** One product in one shop: rpc product_stock(). */
export const ProductStockSchema = z.object({
  basis: z.enum(["current", "count", "none"]),
  grams: DbInt.optional(),
  units: DbInt.optional(),
  counted_at: z.string().optional(),
  counted_grams: DbInt.optional(),
  counted_units: DbInt.optional(),
  arrived_since: z.boolean().optional(),
});
export type ProductStock = z.infer<typeof ProductStockSchema>;

interface Basis {
  basis?: "current" | "count" | "none";
  counted_at?: string;
  counted_grams?: number;
  counted_units?: number;
  arrived_since?: boolean;
}

function shown(row: Basis, amount: number, unit: Unit): ShownStock {
  if (row.basis === undefined || row.basis === "current") return { kind: "current", quantity: { amount, unit } };
  const counted = unit === "g" ? row.counted_grams : row.counted_units;
  if (row.basis === "none" || counted === undefined || row.counted_at === undefined) return { kind: "unknown" };
  return { kind: "counted", quantity: { amount: counted, unit }, at: row.counted_at, arrivedSince: row.arrived_since === true };
}

export function shownStock(row: StockRow): ShownStock {
  return "remaining_units" in row ? shown(row, row.remaining_units, "unit") : shown(row, row.remaining_grams, "g");
}

export function shownProductStock(stock: ProductStock): ShownStock {
  return stock.units === undefined ? shown(stock, stock.grams ?? 0, "g") : shown(stock, stock.units, "unit");
}

/**
 * The most there can be by the record: the stock itself when it is current. Only for "¿Seguro?"
 * and for how much to reorder; on a screen it would pass for stock.
 */
export function mostThereCanBe(row: StockRow): number {
  return "remaining_units" in row ? row.remaining_units : row.remaining_grams;
}

/** "Agotado": none left by the record, or by a last count of nothing with no arrival since. */
export function soldOut(stock: ShownStock): boolean {
  if (stock.kind === "current") return stock.quantity.amount <= 0;
  return stock.kind === "counted" && stock.quantity.amount === 0 && !stock.arrivedSince;
}

export const NO_STOCK_DATA = "sin datos";

/** "contado hoy", "contado ayer", "contado el 26/12". */
export function countedWhen(at: string, today: string = madridToday()): string {
  const day = madridToday(new Date(at));
  if (day === today) return "contado hoy";
  if (day === addDays(today, -1)) return "contado ayer";
  return `contado el ${formatDateMadrid(at).slice(0, 5)}`;
}

/** "2,5 cajas". `caseSize`: grams of a crate, or units of a case. */
export function casesText(amount: number, caseSize: number): string {
  const cases = caseSize > 0 ? roundHalfUp(amount / caseSize, 1) : 0;
  return `${formatCrates(cases)} ${cases === 1 ? CRATE_WORDS.one : CRATE_WORDS.other}`;
}

/** "36 uds · 3,0 cajas", "contado ayer: 2,5 cajas", "contado ayer: nada", "sin datos". */
export function stockLabel(stock: ShownStock, caseSize: number, today: string = madridToday()): string {
  if (stock.kind === "unknown") return NO_STOCK_DATA;
  const { amount, unit } = stock.quantity;
  if (stock.kind === "current") return `${formatQuantity({ amount, unit })} · ${casesText(amount, caseSize)}`;
  const counted = amount === 0 ? "nada" : unit === "unit" ? formatQuantity({ amount, unit }) : casesText(amount, caseSize);
  return `${countedWhen(stock.at, today)}: ${counted}${stock.arrivedSince ? ", y ha llegado más" : ""}`;
}
