import { kgToGrams, lineTotal, parseDecimalInput } from "@/lib/money";
import type { ScaleStatus } from "@/lib/scale/types";
import { MAX_LINE_GRAMS } from "./ticket";

/**
 * Decides whether the weight on the scale at the instant of a product tap can be
 * added to the ticket. Pure, so the rules are unit-tested rather than buried in UI.
 */

export interface WeighingInput {
  status: ScaleStatus;
  grams: number;
  stable: boolean;
  overload: boolean;
  stale: boolean;
}

export type WeighingProblem = "no-scale" | "no-signal" | "simulator-off" | "overload" | "negative" | "no-weight" | "unstable" | "too-heavy" | "no-price" | "no-amount";

export type WeighingCheck = { ok: true; grams: number } | { ok: false; problem: WeighingProblem; message: string };

export const WEIGHING_MESSAGES: Readonly<Record<WeighingProblem, string>> = {
  "no-scale": "Conecta la balanza",
  "simulator-off": "El simulador está apagado: pesa en la balanza",
  "no-signal": "Sin señal de la balanza",
  overload: "Sobrecarga: retira peso de la balanza",
  negative: "Peso negativo: pon la balanza a cero",
  "no-weight": "Pon el producto en la balanza",
  unstable: "Esperando peso estable",
  "too-heavy": "Máximo 100 kg por pesada",
  "no-price": "Producto sin precio: avisa al encargado",
  "no-amount": "Muy poco peso: saldría a 0,00 €",
};

function fail(problem: WeighingProblem): WeighingCheck {
  return { ok: false, problem, message: WEIGHING_MESSAGES[problem] };
}

export interface WeighingOptions {
  /** "Simulador de balanza" in Funciones. Off unless said: an invented weight is never accepted. */
  simulator?: boolean;
}

/** Weight rules only: a stable, positive, integer reading of at most 100 kg (also the merma limit). */
export function checkScaleWeight(scale: WeighingInput, { simulator = false }: WeighingOptions = {}): WeighingCheck {
  if (scale.status === "simulated" && !simulator) return fail("simulator-off");
  if (scale.status !== "connected" && scale.status !== "simulated") {
    return simulator ? { ok: false, problem: "no-scale", message: `${WEIGHING_MESSAGES["no-scale"]} o usa el simulador` } : fail("no-scale");
  }
  if (scale.stale) return fail("no-signal");
  if (scale.overload) return fail("overload");
  if (!Number.isInteger(scale.grams)) return fail("no-weight");
  if (scale.grams < 0) return fail("negative");
  if (scale.grams === 0) return fail("no-weight");
  if (!scale.stable) return fail("unstable");
  if (scale.grams > MAX_LINE_GRAMS) return fail("too-heavy");
  return { ok: true, grams: scale.grams };
}

/** No live reading to use: a merma may then be typed in kilos instead (never a sale). */
export function isScaleUnavailable(check: WeighingCheck): boolean {
  return !check.ok && (check.problem === "no-scale" || check.problem === "no-signal" || check.problem === "simulator-off");
}

export type TypedWeight = { ok: true; grams: number } | { ok: false; message: string };

/** A weight typed in kilos ("0,350"): 1 g to 100 kg, at most grams. A dot also works as decimal mark. */
export function parseTypedWeight(raw: string): TypedWeight {
  const text = raw.trim();
  if (text === "") return { ok: false, message: "Escribe el peso en kilos, por ejemplo 0,350." };
  const kg = parseDecimalInput(text);
  if (kg === null) return { ok: false, message: "Escribe solo números, con coma para los decimales: 0,350." };
  if (/[.,]\d{4,}$/.test(text)) return { ok: false, message: "Como mucho tres decimales: los gramos." };
  if (kg <= 0) return { ok: false, message: "El peso tiene que ser mayor que cero." };
  const grams = kgToGrams(kg);
  if (grams > MAX_LINE_GRAMS) return { ok: false, message: "Máximo 100 kg de una vez." };
  return { ok: true, grams };
}

/** Selling also needs a price, and an amount: there is no line and no sale of 0,00 €. */
export function checkWeighing(scale: WeighingInput, pricePerKg: number, options: WeighingOptions = {}): WeighingCheck {
  const weight = checkScaleWeight(scale, options);
  if (!weight.ok) return weight;
  if (!(pricePerKg > 0)) return fail("no-price");
  if (lineTotal(weight.grams, pricePerKg) === 0) return fail("no-amount");
  return weight;
}
