import { formatCount, formatEur, parseDecimalInput } from "@/lib/money";
import type { OrderTotal } from "./types";

/** What an order costs and how it stands to the budget. An estimate at the prices of the last purchases. Pure. */

/**
 * `trueCost`: per kilo (`grams` a crate) or per unit (`units` a case), with its own tax, 4 decimals.
 * null = no price; a cost of 0 counts as none.
 */
export function lineCents(crates: number, per: { grams: number } | { units: number | null }, trueCost: number | null): number | null {
  if (trueCost === null || trueCost <= 0) return null;
  const size = "grams" in per ? per.grams : per.units;
  if (size === null) return null;
  // Whole numbers until the one rounding, to the cent.
  const exact = Math.round(trueCost * 10_000) * size * crates;
  const scale = "grams" in per ? 100_000 : 100;
  return Math.floor((2 * exact + scale) / (2 * scale));
}

const eur = (cents: number) => formatEur(cents / 100);
const PRODUCTS = { one: "producto sin precio", other: "productos sin precio" } as const;

export interface MoneyWords {
  main: string;
  /** How it stands to the budget, or what is missing. */
  note: string | null;
  /** More than the budget. */
  over: boolean;
  /** No budget applies: offer to set one. */
  offer: boolean;
}

/** `budget` in euros; null = none. An incomplete total never says what is left. */
export function moneyWords(total: OrderTotal, budget: number | null): MoneyWords {
  const limit = budget === null ? null : Math.round(budget * 100);
  const unpriced = total.unpriced === 0 ? null : `${formatCount(total.unpriced, PRODUCTS)}: el total real será mayor`;
  if (total.priced === 0) {
    const main = total.unpriced > 0 ? "Sin precios de compra todavía" : limit === null ? "Sin presupuesto" : `Presupuesto ${eur(limit)}`;
    return { main, note: null, over: false, offer: limit === null };
  }
  if (limit === null) return { main: unpriced === null ? `Pedido: ${eur(total.cents)}` : `Con precio, ${eur(total.cents)}`, note: unpriced, over: false, offer: true };
  const main = `${unpriced === null ? "" : "Con precio, "}${eur(total.cents)} de ${eur(limit)}`;
  const over = total.cents - limit;
  if (unpriced !== null) return { main, note: over > 0 ? `Te pasas al menos ${eur(over)}` : unpriced, over: over > 0, offer: false };
  return { main, note: over > 0 ? `Te pasas ${eur(over)}` : over < 0 ? `Quedan ${eur(-over)}` : "Justo lo previsto", over: over > 0, offer: false };
}

export const BUDGET_REFUSED = "Escribe un importe mayor que 0, por ejemplo 600.";

/** The budget as typed, in euros; null = refused. */
export function parseBudget(raw: string): number | null {
  const typed = raw.replace("€", "").replace(/\s/g, "");
  // A dot before exactly three digits is thousands: "1.200" is twelve hundred euros, never 1,20 (DECISIONS 95).
  const thousands = /^[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/.test(typed);
  // Any other dot before three digits is no amount that can be read.
  if (!thousands && /[1-9]\d*\.\d{3}(?!\d)/.test(typed)) return null;
  const value = parseDecimalInput(thousands ? typed.replaceAll(".", "") : typed);
  if (value === null || value < 0.01 || value > 99_999_999) return null;
  return Math.round(value * 100) / 100;
}
