import type { Sum } from "@/lib/admin/sum";
import { formatCount, formatKg } from "@/lib/money";
import type { QuestionId, TillEvent, TillEventPayload } from "./events";
import { SCALE_QUESTION_WORDS } from "./scale-words";
import type { ClosingInfo } from "./types";

/**
 * The words of what only a person can say, one entry per question: for the form that asks at once
 * (questions.ts) and for an entry that came back from the server with it. Each feature writes its own;
 * a question without words is shown as a refusal. Client-safe.
 */

export interface AskWords {
  question: string;
  text?: string;
  sum?: Sum;
  answers: [Choice, Choice];
  quiet?: Choice;
  note?: string;
  /** For the public demo. */
  english?: string;
}

/** `payload`: the whole entry as it goes with this answer. `form`: back to what was typed. `remove`: nothing is sent. */
export type Choice = { label: string } & ({ payload: TillEvent["payload"] } | { then: "form" | "remove" });

export type QuestionWords = (data: Record<string, unknown>, event: Pick<TillEvent, "kind" | "payload">, info: ClosingInfo | null) => AskWords | null;

/** `data.product`: its name, which the form adds. The record is never mentioned. */
const overStock: QuestionWords = (data, event) => {
  if (event.kind !== "waste") return null;
  const payload = event.payload as TillEventPayload<"waste">;
  const amount = payload.units === undefined ? formatKg(payload.grams ?? 0) : formatCount(payload.units, { one: "unidad", other: "unidades" });
  const many = payload.units === 1 ? "Es" : "Son";
  const product = typeof data.product === "string" ? ` de ${data.product}` : "";
  return {
    question: `¿Seguro? ${many} ${amount}${product}.`,
    text: "Mira si la cantidad está bien.",
    answers: [
      { label: "Cambiar", then: "form" },
      { label: "Sí, está bien", payload: { ...payload, answers: { ...payload.answers, over_stock: "yes" } } },
    ],
  };
};

export const QUESTION_WORDS: Partial<Record<QuestionId, QuestionWords>> = {
  over_stock: overStock,
  ...SCALE_QUESTION_WORDS,
};
