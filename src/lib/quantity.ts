import { formatKg, formatKgNumber } from "@/lib/money";

/**
 * A stock quantity with the unit it is counted in. Everything sold today is weighed:
 * integer grams, shown in kilos.
 */
export type Unit = "g";

export interface Quantity {
  /** An integer number of `unit`. */
  amount: number;
  unit: Unit;
}

const UNITS: Record<Unit, { label: string; full: (amount: number) => string; bare: (amount: number) => string }> = {
  g: { label: "kg", full: formatKg, bare: formatKgNumber },
};

/** What a shown figure is in: "kg". */
export function unitLabel(unit: Unit): string {
  return UNITS[unit].label;
}

/** "1,230 kg" */
export function formatQuantity({ amount, unit }: Quantity): string {
  return UNITS[unit].full(amount);
}

/** "1,230", for a column whose unit is stated once. */
export function formatQuantityNumber({ amount, unit }: Quantity): string {
  return UNITS[unit].bare(amount);
}
