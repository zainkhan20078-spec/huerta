/**
 * Euro amounts as the screens print them (es-ES: "1.234,50 €", "2,39 €/kg"), in whole cents,
 * and the line-total rule worked out independently of the app, so a spec can check its sums.
 */

const AMOUNT = /(-?\d{1,3}(?:\.\d{3})*),(\d{2})\s?€/;

/** The first euro amount in a text, in cents: "Cobrado 1.234,50 €" -> 123450. */
export function centsIn(text: string): number {
  const match = AMOUNT.exec(text);
  if (match === null) throw new Error(`no euro amount in "${text}"`);
  return Number(match[1].replace(/\./g, "") + match[2]);
}

/** grams × price per kg, rounded half-up to the cent: 1230 g × 179 c/kg -> 220. */
export function lineTotalCents(grams: number, centsPerKg: number): number {
  return Math.round((grams * centsPerKg) / 1000);
}
