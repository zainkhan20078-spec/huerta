import { z } from "zod";
import type { InventoryRow, UnitInventoryRow } from "@/lib/contracts";
import { SOLD_OUT_MAX } from "@/lib/day-close/types";
import { CRATE_WORDS, formatCrates, formatCratesCount, roundHalfUp } from "@/lib/money";
import { formatQuantity, type Quantity, type Unit } from "@/lib/quantity";
import { DbInt } from "@/lib/supabase/values";
import { addDays, formatDateMadrid, madridToday } from "@/lib/time";

/**
 * What a person sees as the stock of a product in a shop. The database decides whether stock is
 * current (private.stock_basis); this only turns its answer into words, so the tablets, the
 * owner's screens and the messages say the same. Client-safe.
 *
 *   const shown = shownStock(row);
 *   stockLabel(shown, product.default_crate_weight_grams)   // "½ caja, contado ayer"
 */

export type ShownStock =
  /** It is known: show the quantity. */
  | { kind: "current"; quantity: Quantity }
  /** Goods may have left without a record since: show the last count and its date, never the ledger sum. */
  | { kind: "counted"; quantity: Quantity; quarters: number | null; at: string; arrivedSince: boolean }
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
  counted_quarters: DbInt.optional(),
  arrived_since: z.boolean().optional(),
});
export type ProductStock = z.infer<typeof ProductStockSchema>;

interface Basis {
  basis?: "current" | "count" | "none";
  counted_at?: string;
  counted_grams?: number;
  counted_units?: number;
  counted_quarters?: number;
  arrived_since?: boolean;
}

function shown(row: Basis, amount: number, unit: Unit): ShownStock {
  if (row.basis === undefined || row.basis === "current") return { kind: "current", quantity: { amount, unit } };
  const counted = unit === "g" ? row.counted_grams : row.counted_units;
  if (row.basis === "none" || counted === undefined || row.counted_at === undefined) return { kind: "unknown" };
  return { kind: "counted", quantity: { amount: counted, unit }, quarters: row.counted_quarters ?? null, at: row.counted_at, arrivedSince: row.arrived_since === true };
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

/** "Agotado", at the day close's own limit: next to nothing left by the record, or by the last count with no arrival since. */
export function soldOut(stock: ShownStock): boolean {
  if (stock.kind === "unknown" || (stock.kind === "counted" && stock.arrivedSince)) return false;
  return stock.quantity.amount <= SOLD_OUT_MAX[stock.quantity.unit];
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

const FRACTIONS = ["", "¼", "½", "¾"] as const;

/** Crates as they were tapped: "½ caja", "1 caja", "2 ¼ cajas". The crate may weigh something else by now. */
export function quartersText(quarters: number): string {
  const count = [Math.floor(quarters / 4) || "", FRACTIONS[quarters % 4]].filter(Boolean).join(" ");
  return `${count} ${quarters <= 4 ? CRATE_WORDS.one : CRATE_WORDS.other}`;
}

/** "3 cajas (36 uds)", "½ caja, contado ayer", "nada, contado ayer", "sin datos". */
export function stockLabel(stock: ShownStock, caseSize: number, today: string = madridToday()): string {
  if (stock.kind === "unknown") return NO_STOCK_DATA;
  const { amount, unit } = stock.quantity;
  if (stock.kind === "current") return caseSize > 0 ? `${formatCratesCount(amount / caseSize)} (${formatQuantity({ amount, unit })})` : formatQuantity({ amount, unit });
  const counted = amount === 0 ? "nada" : stock.quarters !== null ? quartersText(stock.quarters) : unit === "unit" ? formatQuantity({ amount, unit }) : casesText(amount, caseSize);
  return `${counted}, ${countedWhen(stock.at, today)}${stock.arrivedSince ? ", y ha llegado más" : ""}`;
}
