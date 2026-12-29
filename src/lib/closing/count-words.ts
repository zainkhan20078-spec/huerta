import { fmtKg } from "@/lib/bot/format";
import type { BotLocale } from "@/lib/env";
import { CRATE_WORDS, formatCount } from "@/lib/money";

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
  /** Of `record`, the crates that have no price yet: their grams and how many. */
  unpriced?: { grams: number; crates: number };
}

/** "con 3 cajas sin publicar": said wherever a record holds crates that had no price when it was counted. Null without any. */
export function unpricedWords(unpriced: OddCount["unpriced"], locale: BotLocale = "es"): string | null {
  if (!unpriced || unpriced.grams <= 0) return null;
  const { crates } = unpriced;
  if (locale === "en") return `with ${crates} ${crates === 1 ? "crate" : "crates"} not yet priced`;
  return `con ${formatCount(crates, CRATE_WORDS)} sin publicar`;
}

/** "han contado 0,000 kg y debía haber 40,000 kg.": to the gram, as the owner controls it. */
export function oddCountWords({ counted, record, tillOn, unpriced }: OddCount, locale: BotLocale = "es"): string {
  const there = Math.max(record, 0);
  const note = unpricedWords(unpriced, locale);
  const end = note === null ? "." : ` (${note}).`;
  if (locale === "en") return tillOn ? `${fmtKg(counted, locale)} counted, ${fmtKg(there, locale)} on record${end}` : `${fmtKg(counted, locale)} counted, and there could be ${fmtKg(there, locale)} at most${end}`;
  return tillOn ? `han contado ${fmtKg(counted, locale)} y debía haber ${fmtKg(there, locale)}${end}` : `han contado ${fmtKg(counted, locale)} y como mucho podía haber ${fmtKg(there, locale)}${end}`;
}

