import { NOT_OPENED_NAME, WEEKLY_CLOSURE_NAME } from "./closing-days";

/** The calendar's event names as a sentence says them. Client-safe. */

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "San Valero (Zaragoza)" -> "San Valero"; "Nochevieja – uvas" -> "Uvas de Nochevieja". */
export function eventLabel(name: string): string {
  const plain = name.replace(/\s*\([^)]*\)/g, "").trim();
  const [event, detail] = plain.split(/\s+–\s+/);
  return detail === undefined ? plain : `${capital(detail)} de ${event}`;
}

/** The day itself and what of it an event is about: "Nochevieja – uvas" -> ["Nochevieja", "uvas"]. */
export function eventParts(name: string): { event: string; detail: string | null } {
  const [event, detail] = name.replace(/\s*\([^)]*\)/g, "").trim().split(/\s+–\s+/);
  return { event, detail: detail ?? null };
}

/** After "Cerrado por" or "cierran por": the holiday, or the week's day off. */
export function closureReason(name: string): string {
  return name === WEEKLY_CLOSURE_NAME ? "descanso semanal" : eventLabel(name);
}

/** A day no shop opened: "Cerrado por Navidad", or what the owner said of it. */
export function closedPhrase(name: string): string {
  return name === NOT_OPENED_NAME ? "No abrió ninguna tienda" : `Cerrado por ${closureReason(name)}`;
}
