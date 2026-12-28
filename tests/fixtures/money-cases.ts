import type { IvaRate } from "@/lib/contracts";
import type { Offer } from "@/lib/money";

/** Sums that TypeScript and SQL must both get right: the tablet shows one, the server stores the other. */

export const TRUE_COST_CASES: ReadonlyArray<{ cost: number; iva: IvaRate; expected: number }> = [
  { cost: 1, iva: 4, expected: 1.045 },
  { cost: 1, iva: 10, expected: 1.114 },
  { cost: 1, iva: 21, expected: 1.262 },
  { cost: 1.35, iva: 4, expected: 1.4108 }, // 1.41075: half up
  { cost: 0.0001, iva: 21, expected: 0.0001 },
  { cost: 999.9999, iva: 21, expected: 1261.9999 },
  { cost: 0, iva: 10, expected: 0 },
];

/** 35 % on top of the cost with tax. */
export const RETAIL_CASES: ReadonlyArray<{ cost: number; iva: IvaRate; markup: number; price: number }> = [
  { cost: 1, iva: 4, markup: 35, price: 1.41 },
  { cost: 1, iva: 10, markup: 35, price: 1.5 },
  { cost: 1, iva: 21, markup: 35, price: 1.7 },
];

const TWO_FOR_280: Offer = { units: 2, price: 2.8 };

export const OFFER_CASES: ReadonlyArray<{ units: number; unitPrice: number; offer: Offer | null; total: number }> = [
  { units: 1, unitPrice: 1.5, offer: TWO_FOR_280, total: 1.5 },
  { units: 2, unitPrice: 1.5, offer: TWO_FOR_280, total: 2.8 },
  { units: 3, unitPrice: 1.5, offer: TWO_FOR_280, total: 4.3 },
  { units: 4, unitPrice: 1.5, offer: TWO_FOR_280, total: 5.6 },
  { units: 5, unitPrice: 1.5, offer: TWO_FOR_280, total: 7.1 },
  { units: 3, unitPrice: 1.5, offer: null, total: 4.5 },
  { units: 7, unitPrice: 0.35, offer: { units: 3, price: 1 }, total: 2.35 },
  { units: 1000, unitPrice: 0.07, offer: { units: 100, price: 6.99 }, total: 69.9 },
];

/** For a scale: per unit, down to the cent, so nobody pays more than the sign says. */
export const SCALE_OFFER_CASES: ReadonlyArray<{ offer: Offer; price: number; exact: boolean }> = [
  { offer: TWO_FOR_280, price: 1.4, exact: true },
  { offer: { units: 2, price: 2.75 }, price: 1.37, exact: false },
  { offer: { units: 3, price: 1 }, price: 0.33, exact: false },
];
