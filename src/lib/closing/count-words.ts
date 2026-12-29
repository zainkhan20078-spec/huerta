import { fmtKg } from "@/lib/bot/format";
import type { BotLocale } from "@/lib/env";

/**
 * A count that could not be right by the record, as the owner reads it, in Cierre and in the night message. Only
 * the owner: it says what the record held. Never a name, never money. Pure. (H)
 */

export interface OddCount {
  /** Grams counted. */
  counted: number;
  /** What the record held then; where the scale sells, plus the crates without a price: the most there could be. */
  record: number;
  /** The shop sells on the tablet. Else only "more than can be there" is odd. */
  tillOn: boolean;
}

/** "han contado 0,000 kg y debía haber 40,000 kg.": to the gram, as the owner controls it. */
export function oddCountWords({ counted, record, tillOn }: OddCount, locale: BotLocale = "es"): string {
  const there = Math.max(record, 0);
  if (locale === "en") return tillOn ? `${fmtKg(counted, locale)} counted, ${fmtKg(there, locale)} on record.` : `${fmtKg(counted, locale)} counted, and there could be ${fmtKg(there, locale)} at most.`;
  return tillOn ? `han contado ${fmtKg(counted, locale)} y debía haber ${fmtKg(there, locale)}.` : `han contado ${fmtKg(counted, locale)} y como mucho podía haber ${fmtKg(there, locale)}.`;
}

