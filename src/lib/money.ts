import type { IvaRate } from "./contracts";

/**
 * Money & weight arithmetic shared by client and server.
 *
 * All rounding is HALF-UP on integer sub-units so results match PostgreSQL's
 * `round(numeric, 2)` exactly (prices are never negative). Never use toFixed()
 * for rounding: it inherits binary floating point errors (1.005 -> "1.00").
 */

export const DEFAULT_MARKUP_PERCENT = 35;
/** Markup % below which the review screen renders the markup in alert red. */
export const LOW_MARKUP_THRESHOLD_PERCENT = 15;
export const MARKUP_PRESETS = [
  { value: 20, label: "20\u00a0% oferta" },
  { value: 35, label: "35\u00a0% normal" },
  { value: 50, label: "50\u00a0% premium" },
] as const;

/**
 * What the shops pay on top of the invoice price, in ‰: IVA + recargo de equivalencia
 * (4 + 0,5 · 10 + 1,4 · 21 + 5,2). The one place in TypeScript; private.tax_per_mille() is the
 * one in SQL, and tests/sql/money-parity.test.ts compares them. Food rates have changed by decree.
 */
export const TAX_PER_MILLE: Readonly<Record<IvaRate, number>> = { 4: 45, 10: 114, 21: 262 };

/** The surcharge at 4 % IVA, for the texts of screens that do not know a product's own rate yet. */
export const COST_SURCHARGE_PERCENT = TAX_PER_MILLE[4] / 10;

export const MAX_PRICE_PER_KG = 999.99;
export const MAX_COST_PER_KG = 999.9999;
export const MIN_MARKUP_PERCENT = -99.99;
export const MAX_MARKUP_PERCENT = 999.99;

/** Rounds a non-negative or negative number to `decimals` places, half away from zero. */
export function roundHalfUp(value: number, decimals: number): number {
  if (!Number.isFinite(value)) throw new RangeError(`roundHalfUp: non-finite value ${value}`);
  const factor = 10 ** decimals;
  // Pre-round to 9 significant decimals to neutralise representation noise (e.g. 1.005 * 100 = 100.49999999999999).
  const scaled = Number((Math.abs(value) * factor).toFixed(9));
  const rounded = Math.round(scaled) / factor;
  return value < 0 ? -rounded : rounded;
}

/** € -> integer cents (half-up). */
export function toCents(eur: number): number {
  return Math.round(Number((eur * 100).toFixed(6)));
}

/** €/kg with up to 4 decimals -> integer 1/10000 € units. */
function toMicroEuros(costPerKg: number): number {
  return Math.round(Number((costPerKg * 10_000).toFixed(6)));
}

/*
 * In the three functions below `costPerKg` is the supplier cost AS PRINTED on the invoice
 * (ex tax); each one works on trueCostPerKg() of it. Do not pass an already taxed cost.
 */

/** Printed cost (€/kg or € per unit) -> cost with IVA + recargo, 4 decimals half-up (exact integer math). */
export function trueCost(cost: number, iva: IvaRate): number {
  return Math.round((toMicroEuros(cost) * (1000 + TAX_PER_MILLE[iva])) / 1000) / 10_000;
}

/** trueCost() at 4 %. Prefer trueCost() with the product's own rate. */
export function trueCostPerKg(costPerKg: number): number {
  return trueCost(costPerKg, 4);
}

/**
 * Retail €/kg = true cost €/kg × (1 + markup/100), rounded half-up to cents.
 * Integer arithmetic: cost in 1e-4 € × factor in 1e-4 units -> 1e-8 € -> cents.
 */
export function applyMarkup(costPerKg: number, markupPercent: number, iva: IvaRate = 4): number {
  if (costPerKg < 0) throw new RangeError("costPerKg must be >= 0");
  const costU = toMicroEuros(trueCost(costPerKg, iva)); // 1e-4 €
  const factorU = Math.round(Number(((100 + markupPercent) * 100).toFixed(6))); // 1e-4 (10000 = ×1.00)
  if (factorU < 0) return 0;
  const cents = Math.round((costU * factorU) / 1_000_000); // (1e-4 × 1e-4) € = 1e-8 € ; /1e6 -> 1e-2 €
  return cents / 100;
}

/**
 * Markup % implied by a retail price: (price / true cost − 1) × 100, 2 decimals.
 * Returns null when cost is 0 (markup undefined).
 */
export function markupFromPrice(costPerKg: number, pricePerKg: number, iva: IvaRate = 4): number | null {
  if (!(costPerKg > 0)) return null;
  return roundHalfUp((pricePerKg / trueCost(costPerKg, iva) - 1) * 100, 2);
}

/** Gross margin on price: (price − true cost) / price × 100, 2 decimals. Null when price is 0. */
export function grossMarginPercent(costPerKg: number, pricePerKg: number, iva: IvaRate = 4): number | null {
  if (!(pricePerKg > 0)) return null;
  return roundHalfUp(((pricePerKg - trueCost(costPerKg, iva)) / pricePerKg) * 100, 2);
}

/** line_total = round((grams / 1000) × price_per_kg, 2), exact integer math. Mirrors record_sale(). */
export function lineTotal(grams: number, pricePerKg: number): number {
  if (!Number.isInteger(grams) || grams < 0) throw new RangeError("grams must be a non-negative integer");
  const priceCents = toCents(pricePerKg);
  // grams × cents / 1000 = cents (exact rational); half-up on positive values.
  const cents = Math.round((grams * priceCents) / 1000);
  return cents / 100;
}

/** "units por price €". */
export interface Offer {
  units: number;
  price: number;
}

/** What `units` cost: groups of N at the offer, the rest at the unit price. Mirrors private.offer_total(). */
export function offerTotal(units: number, unitPrice: number, offer: Offer | null): number {
  if (!Number.isInteger(units) || units < 0) throw new RangeError("units must be a non-negative integer");
  if (offer === null) return (units * toCents(unitPrice)) / 100;
  return (Math.floor(units / offer.units) * toCents(offer.price) + (units % offer.units) * toCents(unitPrice)) / 100;
}

/**
 * The price per unit to key into a scale for an offer: rounded down to the cent, so nobody pays
 * more than the sign says. `exact` is false when N units then cost less than the offer.
 */
export function scaleOfferPrice(offer: Offer): { price: number; exact: boolean } {
  const cents = toCents(offer.price);
  return { price: Math.floor(cents / offer.units) / 100, exact: cents % offer.units === 0 };
}

/** Whether N units at the offer cost less than N single ones. One that saves nothing is no offer. Mirrors private.offer_saves(). */
export function offerSaves(unitPrice: number, offer: Offer): boolean {
  return toCents(offer.price) < offer.units * toCents(unitPrice);
}

/**
 * What `units` of a day may have come to on a shop's own scale. It charges the offer's price per unit from N units on, ticket by
 * ticket, and the day's paper does not say how many tickets there were: from all of them at the offer to all of them single.
 * Mirrors private.scale_list_total(), which gives the amount of this range nearest to the one charged.
 */
export function scaleAmountRange(units: number, unitPrice: number, offer: Offer | null): { low: number; high: number } {
  const single = toCents(unitPrice);
  const reduced = offer === null || units < offer.units ? 0 : toCents(scaleOfferPrice(offer).price);
  return { low: (units * (reduced > 0 ? reduced : single)) / 100, high: (units * single) / 100 };
}

/** Sum of € amounts without float drift. */
export function sumEur(values: readonly number[]): number {
  return values.reduce((acc, v) => acc + toCents(v), 0) / 100;
}

export function gramsToKg(grams: number): number {
  return grams / 1000;
}

/** kg (float from a form or the AI) -> integer grams, half-up. */
export function kgToGrams(kg: number): number {
  return Math.round(Number((kg * 1000).toFixed(6)));
}

/** Estimated crates for display: one decimal. */
export function gramsToCrates(grams: number, crateWeightGrams: number): number {
  if (!(crateWeightGrams > 0)) return 0;
  return roundHalfUp(grams / crateWeightGrams, 1);
}

// ---------------------------------------------------------------------------
// Formatting (es-ES: decimal comma, thousands dot). Always render inside an element
// with the `num` (tabular-nums) class.
//
// One grouping rule for every formatter: thousands are always grouped ("1.234,50 €",
// "1.234,500 kg", "1.234"). The es-ES default ("min2") leaves 4-digit numbers
// ungrouped, which put "1234,50 €" next to "12.345,00 €" in the same report column.
// ---------------------------------------------------------------------------

const ES = "es-ES";
const GROUPING = { useGrouping: "always" } as const;

const eurFmt = new Intl.NumberFormat(ES, { ...GROUPING, style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kgFmt = new Intl.NumberFormat(ES, { ...GROUPING, minimumFractionDigits: 3, maximumFractionDigits: 3 });
const pctFmt = new Intl.NumberFormat(ES, { ...GROUPING, minimumFractionDigits: 0, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat(ES, { ...GROUPING, maximumFractionDigits: 0 });
const crateFmt = new Intl.NumberFormat(ES, { ...GROUPING, minimumFractionDigits: 1, maximumFractionDigits: 1 });
const costFmt = new Intl.NumberFormat(ES, { ...GROUPING, minimumFractionDigits: 2, maximumFractionDigits: 4 });
const priceFmt = new Intl.NumberFormat(ES, { ...GROUPING, minimumFractionDigits: 2, maximumFractionDigits: 2 });
const stockFineFmt = new Intl.NumberFormat(ES, { ...GROUPING, maximumFractionDigits: 1 });
const stockWholeFmt = new Intl.NumberFormat(ES, { ...GROUPING, maximumFractionDigits: 0 });
const cratesShortFmt = new Intl.NumberFormat(ES, { ...GROUPING, maximumFractionDigits: 1 });
const plural = new Intl.PluralRules("es");

/** 12.5 -> "12,50 €" */
export function formatEur(value: number): string {
  return eurFmt.format(value);
}

/** 2.99 -> "2,99 €/kg" */
export function formatPricePerKg(value: number): string {
  return `${eurFmt.format(value)}/kg`;
}

/** Supplier cost €/kg with up to 4 decimals: 1.2345 -> "1,2345 €/kg" */
export function formatCostPerKg(value: number): string {
  return `${costFmt.format(value)} €/kg`;
}

/** 1230 g -> "1,230 kg" */
export function formatKg(grams: number): string {
  return `${kgFmt.format(grams / 1000)} kg`;
}

/** 1230 g -> "1,230" (no unit) */
export function formatKgNumber(grams: number): string {
  return kgFmt.format(grams / 1000);
}

/** 35 -> "35 %" ; 17.65 -> "17,65 %" */
export function formatPercent(value: number): string {
  return `${pctFmt.format(value)} %`;
}

/** 1234 -> "1.234" */
export function formatInt(value: number): string {
  return intFmt.format(value);
}

/** The singular and plural form of a noun that follows a count, e.g. CRATE_WORDS. */
export interface CountWords {
  readonly one: string;
  readonly other: string;
}

/** The crates every screen counts: "1 caja", "2 cajas". */
export const CRATE_WORDS = { one: "caja", other: "cajas" } as const;

/** Goods sold by unit: "1 ud", "36 uds". */
export const UNIT_WORDS = { one: "ud", other: "uds" } as const;

/** The form of the noun for `value` (Spanish plural rules): 1 -> "caja"; 0, 2 and 1234 -> "cajas". */
export function pluralWord(value: number, forms: CountWords): string {
  return plural.select(value) === "one" ? forms.one : forms.other;
}

/**
 * A count with its noun in the right number (Spanish plural rules):
 * (1, CRATE_WORDS) -> "1 caja"; 0, 2 and 1234 -> "0 cajas", "2 cajas", "1.234 cajas".
 */
export function formatCount(value: number, forms: CountWords): string {
  return `${formatInt(value)} ${pluralWord(value, forms)}`;
}

/** 3.25 -> "3,3" crates */
export function formatCrates(value: number): string {
  return crateFmt.format(value);
}

// ---------------------------------------------------------------------------
// Screen-only forms: rounded for reading at a glance. Bot messages and reports
// keep the exact formatters above.
// ---------------------------------------------------------------------------

/** 1.79 -> "1,79": the large figure of a price card ("€/kg" is written small beside it). */
export function formatPriceNumber(value: number): string {
  return priceFmt.format(value);
}

/**
 * Stock and intake weights: one decimal under 10 kg ("3,8 kg"), whole kilos from there up
 * ("39 kg"). Never for a weighed quantity (scale, ticket, merma): those keep grams (formatKg).
 */
export function formatStockKg(grams: number): string {
  const fmt = Math.abs(grams) < 10_000 ? stockFineFmt : stockWholeFmt;
  // A few grams below zero round to "-0": show "0". (signDisplay "negative" throws on older browsers.)
  const kg = fmt.format(grams / 1000);
  return `${kg === "-0" ? "0" : kg} kg`;
}

/** 2 -> "2 cajas", 1 -> "1 caja", 0.8 -> "0,8 cajas": no trailing ",0". */
export function formatCratesCount(value: number): string {
  const shown = roundHalfUp(value, 1);
  return `${cratesShortFmt.format(shown)} ${pluralWord(shown, CRATE_WORDS)}`;
}

/** 41.67 -> "42 %": margins, where decimals add nothing. */
export function formatPercentWhole(value: number): string {
  // "+ 0" turns a rounded -0 into 0.
  return `${intFmt.format(roundHalfUp(value, 0) + 0)} %`;
}

/**
 * Parses a user-typed decimal that may use a comma ("2,99") or a dot ("2.99").
 * Returns null for empty / invalid input.
 */
export function parseDecimalInput(raw: string): number | null {
  const s = raw.trim().replace(/\s/g, "");
  if (s === "") return null;
  // Accept a single decimal separator; reject thousands separators to avoid ambiguity.
  if (!/^-?\d*([.,]\d*)?$/.test(s)) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
