import type { TillEventPayload } from "@/lib/closing/events";
import { madridToday, addDays, formatDateMadrid, formatTimeMadrid } from "@/lib/time";
import type { Entry } from "@/lib/offline/outbox";
import { wastePayloadText } from "./waste-entry";

/** The words of "Por enviar". Pure. */

/** "hoy a las 21:12", "ayer a las 20:50", "el 26/12 a las 20:50"; `now`: the time in the shop. */
export function whenText(at: Date, now: Date): string {
  const [day, today] = [madridToday(at), madridToday(now)];
  const when = day === today ? "hoy" : day === addDays(today, -1) ? "ayer" : `el ${formatDateMadrid(at).slice(0, 5)}`;
  return `${when} a las ${formatTimeMadrid(at)}`;
}

/** "¿Quitar esto? 0,900 kg de Kiwi no se descuentan del stock." */
export function removeQuestion({ event, label }: Entry): { question: string; text: string } {
  if (event.kind !== "waste") return { question: "¿Quitar esto?", text: `${label.title}: ${label.detail}. No se guardará.` };
  const payload = event.payload as TillEventPayload<"waste">;
  const product = label.detail.slice(0, Math.max(label.detail.lastIndexOf(", "), 0)) || label.detail;
  return { question: "¿Quitar esto?", text: `${wastePayloadText(payload)} de ${product} no se ${payload.units === 1 ? "descuenta" : "descuentan"} del stock.` };
}

/** What can still be done about a refusal. Correcting cannot help where the switch, the shop or the PIN was the reason. */
export function mendOf(entry: Entry): "retry" | "correct" | null {
  if (entry.refusal?.status === 403) return "retry";
  // The server has this id with other content: what was written first stands.
  return entry.refusal?.code === "EVENT_ID_CONFLICT" ? null : "correct";
}
