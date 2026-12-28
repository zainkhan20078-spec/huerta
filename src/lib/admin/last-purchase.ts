import { formatPercent, roundHalfUp, toCents, trueCost } from "@/lib/money";
import type { IvaRate } from "@/lib/contracts";
import { searchText } from "@/lib/day-close/view";
import { formatLongDayEs } from "@/lib/time";
import { eur } from "./figures";

/** What a product cost the last time, and the sum that makes its price. Costs as printed, without tax. */

/** From this many whole percent, up or down, a moved cost is marked (DECISIONS 40). */
export const COST_JUMP_PERCENT = 10;

export interface LastPurchase {
  cost_per_kg: number;
  supplier_name: string | null;
  invoice_date: string;
}

/** (cost − last) / last in whole percent, half up; null without a last cost to compare with. */
export function costChange(cost: number, last: number | null | undefined): number | null {
  if (last === null || last === undefined || !(last > 0)) return null;
  // In 1/10.000 €, so that 1,00 -> 1,095 is 9,5 % exactly.
  const now = Math.round(cost * 10_000);
  const before = Math.round(last * 10_000);
  const percent = Math.round((Math.abs(now - before) * 100) / before);
  return now < before ? -percent || 0 : percent;
}

/** "sube 14 %", "baja 7 %"; null when nothing moved by a whole percent. */
export function changeWords(percent: number | null): string | null {
  if (percent === null || percent === 0) return null;
  return `${percent > 0 ? "sube" : "baja"} ${formatPercent(Math.abs(percent))}`;
}

export function isCostJump(percent: number | null): boolean {
  return percent !== null && Math.abs(percent) >= COST_JUMP_PERCENT;
}

/** "26 de diciembre", with the year when it is not `reference`'s. */
export function dayWords(isoDay: string, reference: string): string {
  const long = formatLongDayEs(isoDay);
  const day = long.slice(long.indexOf(" ") + 1);
  return isoDay.slice(0, 4) === reference.slice(0, 4) ? day : `${day} de ${isoDay.slice(0, 4)}`;
}

export function otherSupplier(last: LastPurchase, supplier: string | null): boolean {
  return last.supplier_name !== null && supplier !== null && searchText(last.supplier_name) !== searchText(supplier);
}

/** "Antes, 2,17 el 19 de diciembre, otro proveedor." */
export function beforeSentence(last: LastPurchase, line: { supplier_name: string | null; invoice_date: string }): string {
  return `Antes, ${eur(toCents(last.cost_per_kg))} el ${dayWords(last.invoice_date, line.invoice_date)}${otherSupplier(last, line.supplier_name) ? ", otro proveedor" : ""}.`;
}

export interface CostSum {
  /** Thousandths of a euro: the figures shown always add up. */
  invoice: number;
  tax: number;
  cost: number;
  /** null without a price; negative when it sells below cost. */
  gain: number | null;
  price: number | null;
}

export function costSum(printedCost: number, iva: IvaRate, price: number | null): CostSum {
  const invoice = Math.round(roundHalfUp(printedCost, 3) * 1000);
  const cost = Math.round(roundHalfUp(trueCost(printedCost, iva), 3) * 1000);
  const shown = price === null ? null : toCents(price) * 10;
  return { invoice, tax: cost - invoice, cost, gain: shown === null ? null : shown - cost, price: shown };
}

const threeDecimals = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 3, maximumFractionDigits: 3, useGrouping: "always" });

/** 2675 -> "2,675" */
export function milli(value: number): string {
  return threeDecimals.format(value / 1000);
}
