import { ALL_CATEGORY_BRACKETS, IVA_RATES, type CategoryBracket, type IvaRate } from "@/lib/contracts";
import { formatPercent } from "@/lib/money";
import type { DraftLineDto } from "./types";

/**
 * Which IVA rate a product has, and when the owner is asked. A rate nobody has said is null: it is
 * never 4 %. Outside fruit, vegetables and greens a product that was never published has none until
 * somebody answers (DECISIONS 18, 26).
 */

export function isIvaRate(value: number | null | undefined): value is IvaRate {
  return (IVA_RATES as readonly number[]).includes(value ?? -1);
}

/** Fruit, vegetables and greens keep 4 %; every other new product is asked about. */
export function categoryRate(category: CategoryBracket): IvaRate | null {
  return ALL_CATEGORY_BRACKETS.indexOf(category) <= ALL_CATEGORY_BRACKETS.indexOf("Hortaliza") ? 4 : null;
}

/** What the paper says about the rate; 0 % counts as nothing printed. */
function printed(line: Pick<DraftLineDto, "iva_printed">): number | null {
  return line.iva_printed || null;
}

type RateLine = Pick<DraftLineDto, "iva_percent" | "iva_printed" | "product_iva" | "invoice_source">;

/**
 * The rate a waiting line counts with until he answers. A scanned line with nothing printed only
 * copied a rate when it was read, so the product's own of today wins: publishing it must not turn a
 * product back to an old rate, and a product nobody has given one has none, whatever the line holds.
 * A rate typed into "Añadir a mano" is the line's own.
 */
export function draftRate(line: RateLine): IvaRate | null {
  if (line.invoice_source !== "manual" && printed(line) === null) return line.product_iva;
  return line.iva_percent ?? line.product_iva;
}

export interface RateQuestion {
  text: string;
  selected: IvaRate | null;
}

/** The question in the row, or null when there is nothing to ask. Any rate tapped answers it. */
export function rateQuestion(line: RateLine): RateQuestion | null {
  const paper = printed(line);
  const rate = draftRate(line);
  if (isIvaRate(paper)) {
    const known = line.product_iva;
    return known !== null && known !== paper ? { text: `La factura dice IVA ${formatPercent(paper)}. Hasta ahora, ${formatPercent(known)}.`, selected: paper } : null;
  }
  if (paper !== null) return { text: `La factura dice ${formatPercent(paper)}. ¿Qué IVA lleva?`, selected: rate };
  return rate === null ? { text: "Producto nuevo: ¿qué IVA lleva?", selected: null } : null;
}
