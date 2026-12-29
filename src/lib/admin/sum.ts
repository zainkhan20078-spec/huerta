/** A result shown as the sum that makes it (standards, section 4). Texts are ready to print. */

export type SumSign = "" | "+" | "−" | "±" | "=";

export interface SumTerm {
  label: string;
  /** "" for the first term. */
  sign: SumSign;
  value: string;
  /** The value is words ("total al cerrar"), not a figure: said quietly. */
  words?: boolean;
}

export interface Sum {
  terms: SumTerm[];
  result: { label: string; value: string; unit: string };
}

/** A term that can go either way: the sign in front, the amount without it. */
export function signedTerm(label: string, amount: number, format: (amount: number) => string): SumTerm {
  return { label, sign: amount < 0 ? "−" : "+", value: format(Math.abs(amount)) };
}

/** How a screen reader says a sign. */
export const SIGN_WORDS: Record<SumSign, string> = { "": "", "+": "más ", "−": "menos ", "±": "más o menos ", "=": "igual a " };
