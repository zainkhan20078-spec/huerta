import type { TillEventPayload } from "@/lib/closing/events";
import { crateGramsOrNull } from "@/lib/crates";
import { formatInt, formatKg } from "@/lib/money";
import { padValue } from "./pad";
import { MAX_LINE_GRAMS } from "./ticket";

/** What somebody has entered in the waste sheet. The last way of entering it stands. */
export type WasteAmount = { from: "typed"; text: string } | { from: "scale"; grams: number } | { from: "crates"; quarters: 1 | 2 | 3 | 4 };

export const NOTHING_TYPED: WasteAmount = { from: "typed", text: "" };

export interface CratePart {
  quarters: 1 | 2 | 3 | 4;
  grams: number;
  label: string;
  spoken: string;
}

const PARTS = [
  { quarters: 1, label: "¼ caja", spoken: "un cuarto de caja" },
  { quarters: 2, label: "½ caja", spoken: "media caja" },
  { quarters: 3, label: "¾ caja", spoken: "tres cuartos de caja" },
  { quarters: 4, label: "1 caja", spoken: "una caja" },
] as const;

/** The parts of a crate that can be thrown away at once; none when the crate's weight is a mistake. */
export function cratePartsOf(crateGrams: number): CratePart[] {
  const crate = crateGramsOrNull(crateGrams);
  if (crate === null) return [];
  return PARTS.map((p) => ({ ...p, grams: Math.round((crate * p.quarters) / 4) })).filter((p) => p.grams >= 1 && p.grams <= MAX_LINE_GRAMS);
}

export type WasteWeight =
  | { ok: true; grams: number }
  /** `instead`: what was probably meant, 350 typed for 0,350. */
  | { ok: false; problem: "empty" }
  | { ok: false; problem: "too-much"; instead: number | null };

export function weightOf(amount: WasteAmount, parts: readonly CratePart[]): WasteWeight {
  if (amount.from === "scale") return { ok: true, grams: amount.grams };
  if (amount.from === "crates") {
    const part = parts.find((p) => p.quarters === amount.quarters);
    return part ? { ok: true, grams: part.grams } : { ok: false, problem: "empty" };
  }
  const grams = padValue(amount.text, "kg");
  if (grams === null || grams === 0) return { ok: false, problem: "empty" };
  if (grams <= MAX_LINE_GRAMS) return { ok: true, grams };
  return { ok: false, problem: "too-much", instead: /^\d+$/.test(amount.text) ? grams / 1000 : null };
}

/** "0,350 kg", "½ caja (9,000 kg)" */
export function wasteText(amount: WasteAmount, grams: number): string {
  const part = amount.from === "crates" ? PARTS.find((p) => p.quarters === amount.quarters) : undefined;
  return part ? `${part.label} (${formatKg(grams)})` : formatKg(grams);
}

/** An entry's own amount, for a sentence about it. */
export function wastePayloadText({ grams, units }: TillEventPayload<"waste">): string {
  return units === undefined ? formatKg(grams ?? 0) : counted(units, "unidad", "unidades");
}

const counted = (n: number, one: string, other: string): string => `${formatInt(n)} ${n === 1 ? one : other}`;

/** "1 unidad", "12 unidades (1 caja)": whole cases are said as well. */
export function unitWasteText(units: number, unitsPerCase: number): string {
  const said = counted(units, "unidad", "unidades");
  const cases = unitsPerCase > 1 && units % unitsPerCase === 0 ? units / unitsPerCase : 0;
  return cases === 0 ? said : `${said} (${counted(cases, "caja", "cajas")})`;
}
