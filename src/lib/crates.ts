/**
 * What a crate of fruit or vegetables can weigh: from 100 g (raspberries and blueberries come
 * in 125 g trays, and a factura may count each one) to a 500 kg pallet bin (watermelons,
 * pumpkins). The database holds the same limits (private.crate_weight_ok,
 * 20261228220000_till_fixes.sql).
 */
export const MIN_CRATE_GRAMS = 100;
export const MAX_CRATE_GRAMS = 500_000;
/** A product's crate weight when nothing states it (products.default_crate_weight_grams). */
export const DEFAULT_CRATE_GRAMS = 10_000;
export const CRATE_WEIGHT_RANGE = "entre 0,1 y 500 kg";

export function isCrateWeight(grams: number): boolean {
  return grams >= MIN_CRATE_GRAMS && grams <= MAX_CRATE_GRAMS;
}

/** A stored crate weight, or null when it is a mistake: then no figure is counted in crates. */
export function crateGramsOrNull(grams: number): number | null {
  return isCrateWeight(grams) ? grams : null;
}
