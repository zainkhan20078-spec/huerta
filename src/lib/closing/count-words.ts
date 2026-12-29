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

/** "40 kg", "11,4 kg", "0". Nobody reads "40,000" as forty. */
const grams = (n: number, locale: BotLocale) => (n === 0 ? "0" : `${new Intl.NumberFormat(locale === "es" ? "es-ES" : "en-GB", { maximumFractionDigits: 3 }).format(n / 1000)} kg`);

/** "han contado 0 y debía haber 40 kg." */
export function oddCountWords({ counted, record, tillOn }: OddCount, locale: BotLocale = "es"): string {
  const there = Math.max(record, 0);
  if (locale === "en") return tillOn ? `${grams(counted, locale)} counted, ${grams(there, locale)} on record.` : `${grams(counted, locale)} counted, and there could be ${grams(there, locale)} at most.`;
  return tillOn ? `han contado ${grams(counted, locale)} y debía haber ${grams(there, locale)}.` : `han contado ${grams(counted, locale)} y como mucho podía haber ${grams(there, locale)}.`;
}

