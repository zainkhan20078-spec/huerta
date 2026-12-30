import { formatQuantity } from "@/lib/quantity";
import { countedWhen, quartersText, type ShownStock } from "@/lib/stock";

/** The short forms of lib/stock's words, for a tile and a table cell. */

export type CountedStock = Extract<ShownStock, { kind: "counted" }>;

/** A stock under one crate, as rounded to one decimal: 0,95 and up is not said to be 1,0. */
export function underOne(crates: number): number {
  return Math.min(crates, 0.9);
}

/** Counted "Nada" and nothing has arrived since: then, and only then, a count says a product ran out. */
export function countedOut(stock: CountedStock): boolean {
  return stock.quantity.amount <= 0 && !stock.arrivedSince;
}

/** "hoy", "ayer", "26/12". */
export function countedDay(at: string, today: string): string {
  return countedWhen(at, today).replace(/^contado (el )?/, "");
}

/** As it was counted: "½ caja" as it was tapped, "8,350 kg" as it was weighed. */
export function countedFigure(stock: CountedStock): string {
  return stock.quarters !== null ? quartersText(stock.quarters) : formatQuantity(stock.quantity);
}
