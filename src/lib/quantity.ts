import type { SoldBy } from "@/lib/contracts";
import { formatCount, formatInt, formatKg, formatKgNumber, UNIT_WORDS } from "@/lib/money";

/**
 * A stock quantity with the unit it is counted in: integer grams, shown in kilos, or whole
 * units of packaged goods. The two are never added up. A Record<Unit, …> does not compile
 * until it says what it does with both.
 */
export type Unit = "g" | "unit";

export const UNIT_OF: Readonly<Record<SoldBy, Unit>> = { weight: "g", unit: "unit" };

export interface Quantity {
  /** An integer number of `unit`. */
  amount: number;
  unit: Unit;
}

const UNITS: Record<Unit, { label: string; full: (amount: number) => string; bare: (amount: number) => string }> = {
  g: { label: "kg", full: formatKg, bare: formatKgNumber },
  unit: { label: "uds", full: (n) => formatCount(n, UNIT_WORDS), bare: formatInt },
};

/** What a shown figure is in: "kg" or "uds". */
export function unitLabel(unit: Unit): string {
  return UNITS[unit].label;
}

/** "1,230 kg" or "36 uds" */
export function formatQuantity({ amount, unit }: Quantity): string {
  return UNITS[unit].full(amount);
}

/** "1,230" or "36", for a column whose unit is stated once. */
export function formatQuantityNumber({ amount, unit }: Quantity): string {
  return UNITS[unit].bare(amount);
}
