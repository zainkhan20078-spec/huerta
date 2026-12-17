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

export type WeighingProblem = "no-scale" | "no-signal" | "overload" | "negative" | "no-weight" | "unstable" | "too-heavy" | "no-price";

export type WeighingCheck = { ok: true; grams: number } | { ok: false; problem: WeighingProblem; message: string };

export const WEIGHING_MESSAGES: Readonly<Record<WeighingProblem, string>> = {
  "no-scale": "Conecta la balanza o usa el simulador",
  "no-signal": "Sin señal de la balanza",
  overload: "Sobrecarga: retira peso de la balanza",
  negative: "Peso negativo: pon la balanza a cero",
  "no-weight": "Pon el producto en la balanza",
  unstable: "Esperando peso estable",
  "too-heavy": "Máximo 100 kg por pesada",
  "no-price": "Producto sin precio: avisa al encargado",
};

function fail(problem: WeighingProblem): WeighingCheck {
  return { ok: false, problem, message: WEIGHING_MESSAGES[problem] };
}

/** Weight rules only: a stable, positive, integer reading of at most 100 kg (also the merma limit). */
export function checkScaleWeight(scale: WeighingInput): WeighingCheck {
  if (scale.status !== "connected" && scale.status !== "simulated") return fail("no-scale");
  if (scale.stale) return fail("no-signal");
  if (scale.overload) return fail("overload");
  if (!Number.isInteger(scale.grams)) return fail("no-weight");
  if (scale.grams < 0) return fail("negative");
  if (scale.grams === 0) return fail("no-weight");
  if (!scale.stable) return fail("unstable");
  if (scale.grams > MAX_LINE_GRAMS) return fail("too-heavy");
  return { ok: true, grams: scale.grams };
}

/** Selling also needs a price. */
export function checkWeighing(scale: WeighingInput, pricePerKg: number): WeighingCheck {
  const weight = checkScaleWeight(scale);
  if (!weight.ok) return weight;
  if (!(pricePerKg > 0)) return fail("no-price");
  return weight;
}
