import { formatInt } from "@/lib/money";
import { formatLongDayEs, formatTimeMadrid } from "@/lib/time";
import { closingDayAt, shortDay } from "./closing-day";
import type { ClosingDay, ClosingStepId } from "./types";

/** The words of "Cerrar tienda", the same on the tablet, in Cierre and in the messages. Pure. */

export interface StepWords {
  title: string;
  /** Under the title in the list. */
  what(day: ClosingDay): string;
  /** The green key that leads there. */
  verb: string;
  /** After "Falta:". */
  missing: string;
  /** Public demo. */
  english: string;
}

export const STEP_WORDS: Record<ClosingStepId, StepWords> = {
  counts: {
    title: "Qué queda",
    what: ({ to_count }) => (to_count === null || to_count === 0 ? "Contar unos pocos productos" : to_count === 1 ? "Contar 1 producto" : `Contar ${formatInt(to_count)} productos`),
    verb: "Contar qué queda",
    missing: "contar qué queda",
    english: "Count what is left",
  },
  scale_sales: { title: "Ventas de la balanza", what: () => "El total de cada balanza", verb: "Apuntar el total", missing: "el total de la balanza", english: "The day's total, from the scale" },
  cash_count: { title: "Contar el dinero", what: () => "Billetes, tarjeta y Bizum", verb: "Contar el dinero", missing: "contar el dinero", english: "Count the cash drawer" },
};

/** ?paso= of the owner's link to a step: /pos/3?cerrar=2026-12-28&paso=ventas. */
export const STEP_SLUGS: Readonly<Record<string, ClosingStepId | "waste">> = { merma: "waste", queda: "counts", ventas: "scale_sales", dinero: "cash_count" };

/** "contar qué queda, el total de la balanza y contar el dinero" */
export function missingList(ids: readonly ClosingStepId[]): string {
  const words = ids.map((id) => STEP_WORDS[id].missing);
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} y ${words.at(-1)}`;
}

/** "Faltan 3 pasos" */
export function missingHead(count: number): string {
  if (count === 0) return "Todo hecho";
  return count === 1 ? "Falta 1 paso" : `Faltan ${formatInt(count)} pasos`;
}

/** "A las 21:40."; on a later day "El lunes 28 a las 08:05." */
export function closedAtText(finishedAt: string, day: string): string {
  const at = new Date(finishedAt);
  const evening = closingDayAt(at);
  return evening === day ? `A las ${formatTimeMadrid(at)}.` : `El ${shortDay(evening)} a las ${formatTimeMadrid(at)}.`;
}

/** "lunes 28 de diciembre" */
export const longDay = formatLongDayEs;
