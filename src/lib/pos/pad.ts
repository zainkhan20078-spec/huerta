/**
 * The number pad's text (components/pos/pad/NumberPad.tsx). A figure is kept as it was typed, "282,25+310,15",
 * so that half a sum survives a restart; padValue() says what it comes to. Pure and client-safe.
 */

export type PadKind = "eur" | "kg" | "units" | "crates";

export const PAD_KEYS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "+", "¼", "½", "¾", "del"] as const;
export type PadKey = (typeof PAD_KEYS)[number];

const QUARTERS: Readonly<Record<string, number>> = { "¼": 1, "½": 2, "¾": 3 };

interface KindSpec {
  decimals: number;
  /** One whole in what padValue() counts: cents, grams, units, quarters. */
  whole: number;
  /** The most there can be, in the same. */
  max: number;
  /** After a figure, in a sentence. */
  unit: string;
  tooFine: string;
}

const KINDS: Readonly<Record<PadKind, KindSpec>> = {
  eur: { decimals: 2, whole: 100, max: 9_999_999, unit: "€", tooFine: "En euros, dos decimales." },
  kg: { decimals: 3, whole: 1000, max: 5_000_000, unit: "kg", tooFine: "En kilos, tres decimales: los gramos." },
  units: { decimals: 0, whole: 1, max: 99_999, unit: "unidades", tooFine: "Aquí van unidades enteras." },
  crates: { decimals: 0, whole: 4, max: 400, unit: "cajas", tooFine: "Aquí van cajas enteras y cuartos." },
};

export interface Pressed {
  text: string;
  /** Why the key changed nothing, in the words of the shop; null when there is nothing to say. */
  refused: string | null;
}

function termValue(term: string, kind: PadKind): number | null {
  const { decimals, whole } = KINDS[kind];
  const parts = /^(\d*)(?:,(\d*))?([¼½¾])?$/.exec(term);
  if (parts === null) return null;
  const [, digits, fraction, quarter] = parts;
  if (digits === "" && quarter === undefined) return null;
  if (fraction !== undefined && (decimals === 0 || fraction.length > decimals)) return null;
  if (quarter !== undefined && kind !== "crates") return null;
  // Digits only, never a float: 0,29 is 29 cents.
  return Number(digits || "0") * whole + Number((fraction ?? "").padEnd(decimals, "0") || "0") + (quarter === undefined ? 0 : QUARTERS[quarter]);
}

/** Whole cents, grams, units or quarters of a crate; null when nothing is typed, or when it is no text of this pad. */
export function padValue(text: string, kind: PadKind): number | null {
  if (text === "") return null;
  let sum = 0;
  // "282,25+" is 282,25 while the next one is not typed yet.
  for (const term of text.replace(/\+$/, "").split("+")) {
    const value = termValue(term, kind);
    if (value === null) return null;
    sum += value;
  }
  return sum;
}

/** As it stands on the screen: "1.204,8", "282,25 + 310,15". */
export function padShown(text: string): string {
  return text
    .split("+")
    .map((term) => term.replace(/^\d+/, (digits) => digits.replace(/\B(?=(\d{3})+$)/g, ".")))
    .join(" + ")
    .trimEnd();
}

/** One key. `max` in what padValue() counts; each kind has one of its own. */
export function press(text: string, key: PadKey, kind: PadKind, max: number = KINDS[kind].max): Pressed {
  const { decimals, tooFine, unit, whole } = KINDS[kind];
  const no = (refused: string | null): Pressed => ({ text, refused });
  const start = text.lastIndexOf("+") + 1;
  const [before, term] = [text.slice(0, start), text.slice(start)];
  const quarter = /[¼½¾]$/.test(term);

  switch (key) {
    case "del":
      return { text: text.slice(0, -1), refused: null };
    case "+":
      if (term === "") return no(text === "" ? "Primero escribe una cifra." : null);
      return { text: `${text.replace(/,$/, "")}+`, refused: null };
    case ",":
      if (decimals === 0) return no(tooFine);
      if (term.includes(",")) return no("Ya hay una coma.");
      return { text: `${before}${term || "0"},`, refused: null };
  }

  let next: string;
  if (key in QUARTERS) {
    if (kind !== "crates") return no(null);
    // The last one tapped stands. A nought before it says nothing.
    next = `${term.replace(/[¼½¾]$/, "").replace(/^0$/, "")}${key}`;
  } else {
    if (quarter) return no("Primero las cajas enteras, después el cuarto.");
    if ((term.split(",")[1]?.length ?? -1) >= decimals && term.includes(",")) return no(tooFine);
    next = term === "0" ? key : term + key;
  }
  const value = padValue(before + next, kind);
  if (value === null || value > max) return no(`Como mucho ${padShown(String(max / whole).replace(".", ","))} ${unit}.`);
  return { text: before + next, refused: null };
}
