import { formatCrates, formatInt, formatKgNumber, formatPriceNumber } from "@/lib/money";

/**
 * Figures as the owner's screens print them: the number alone (its unit stands once in the
 * head), one precision per kind, a real minus. What did not happen is "–", what is not known
 * "s/d"; neither is ever 0. Always inside an element with the `num` class.
 */

/** Nothing happened. */
export const NOTHING = "–";
/** Not known ("sin datos"). */
export const UNKNOWN = "s/d";
/** The minus sign, as wide as the plus: a hyphen is not one. */
export const MINUS = "−";

const realMinus = (text: string): string => text.replace("-", MINUS);

/** Integer grams as kilos: 1296140 -> "1.296,140". */
export function kg(grams: number): string {
  return realMinus(formatKgNumber(grams));
}

/** Integer cents as euros: 243487 -> "2.434,87". */
export function eur(cents: number): string {
  return realMinus(formatPriceNumber(cents / 100));
}

/** Crates, always with one decimal: 2 -> "2,0". */
export function crates(value: number): string {
  // "+ 0" turns a rounded -0 into 0.
  return realMinus(formatCrates(Math.round(value * 10) / 10 + 0));
}

export function int(value: number): string {
  return realMinus(formatInt(value));
}

/** A change always shows its sign: "+5", "−1,350"; no change has none. */
export function signed(value: number, format: (value: number) => string): string {
  return value > 0 ? `+${format(value)}` : format(value);
}

/** A sentence whose figures never part from their unit, nor "Tienda" from its number, at the end of a line. */
export function keepTogether(text: string): string {
  return text.replace(/(\d) (?=kg|€|%)/g, "$1\u00a0").replace(/(Tienda|tiendas|[Ll]a|[Ll]as) (?=\d)/g, "$1\u00a0");
}

/** The figure, "–" when it is zero and "s/d" when it is null. */
export function figure(value: number | null, format: (value: number) => string): string {
  if (value === null) return UNKNOWN;
  return value === 0 ? NOTHING : format(value);
}
