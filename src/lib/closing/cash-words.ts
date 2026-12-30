import type { Sum, SumTerm } from "@/lib/admin/sum";
import { formatEur, toCents } from "@/lib/money";
import { formatTimeMadrid, WEEKDAY_NAMES_ES, weekdayOf } from "@/lib/time";
import { FITS_UP_TO, type CashSum } from "./cash";
import { closingDayAt } from "./closing-day";
import type { CashResult } from "./types";

/**
 * The words of the drawer, for the tablet, the owner and the message. Nobody is named; a difference is
 * amber, never red, and only when it is big. Client-safe.
 */

/** From this much either way the difference is amber. The words come above FITS_UP_TO (cash.ts). */
export const AMBER_FROM = 500;

/** "−18,60 €", with a real minus and, where asked, the plus. */
export function eurSigned(cents: number, plus = false): string {
  return `${cents < 0 ? "−" : plus && cents > 0 ? "+" : ""}${formatEur(Math.abs(cents) / 100)}`;
}

export interface Verdict {
  text: string;
  amber: boolean;
}

export function verdict(difference: number): Verdict {
  const cents = toCents(difference);
  const amber = Math.abs(cents) >= AMBER_FROM;
  if (cents === 0) return { text: "Cuadra", amber };
  if (Math.abs(cents) <= FITS_UP_TO) return { text: `Cuadra. Diferencia: ${eurSigned(cents)}`, amber };
  return { text: `${cents < 0 ? "Faltan" : "Sobran"} ${formatEur(Math.abs(cents) / 100)}`, amber };
}

/** The last line of the drawer's sum, in cents: within the tolerance it is a difference, never "Faltan" beside "Cuadra". */
export function differenceLine(cents: number): { label: string; value: string } {
  const plain = (text: string) => text.replace(/\s€$/, "");
  if (cents !== 0 && Math.abs(cents) <= FITS_UP_TO) return { label: "Diferencia", value: plain(eurSigned(cents, true)) };
  return { label: cents < 0 ? "Faltan" : cents > 0 ? "Sobran" : "Cuadra", value: plain(formatEur(Math.abs(cents) / 100)) };
}

const dayName = (d: string) => `${WEEKDAY_NAMES_ES[weekdayOf(d)]} ${Number(d.slice(8, 10))}`;

type Why = Pick<CashSum, "missing" | "previous_day" | "takings_from">;

/** On the result: why there is none, one sentence for each thing missing. `scales` = the shop sells on its own. */
export function whyNot({ missing, previous_day }: Why, scales: boolean): string[] {
  return missing.map((m) => {
    switch (m) {
      case "bizum":
        return "Falta el Bizum.";
      case "card":
        return "Falta el total de la tarjeta.";
      case "takings":
        return scales ? "Falta el total de la balanza." : "Falta el total cobrado.";
      case "opening_float":
        return "No se sabe con cuánto dinero se abrió.";
      case "previous_count":
        return previous_day ? `No se sabe cuánto dinero quedó el ${dayName(previous_day)}.` : "No se sabe cuánto dinero quedó el día anterior.";
      case "takings_of_one_day":
        return "El total de la balanza es de dos días.";
      case "unsent_sales":
        return "Hay ventas sin enviar. El resultado saldrá cuando se envíen.";
      case "unsent_entries":
        return "Una tablet tiene algo sin enviar. El resultado saldrá cuando se envíe.";
      case "silent_tablet":
        return "Enciende la otra tablet para saber si cuadra.";
      case "sold_meanwhile":
        return "Se ha cobrado mientras se contaba. Mira otra vez la tarjeta y cuenta otra vez.";
      case "counted_late":
        return "Se contó al día siguiente, cuando ya se había cobrado.";
      case "no_connection":
        return "Sin conexión. El resultado saldrá cuando vuelva.";
    }
  });
}

type Counted = Exclude<CashResult, { status: "none" }>;
type Asked = Pick<Counted, "missing" | "silent" | "others_used" | "asked" | "owner_said">;
export type SilentCash = Asked & { silent: NonNullable<Counted["silent"]> };

/** Another tablet that worked here does not answer, and nothing else is in the way of a result: then somebody is asked. */
export const asksOfOthers = (cash: Asked | null): cash is SilentCash => cash !== null && cash.silent != null && cash.missing.length === 1 && cash.missing[0] === "silent_tablet";

/** A tablet that polls has said something within this time: before it is over nobody is asked. */
export const ANSWERS_WITHIN_MS = 90_000;

/**
 * The question about the tablets that do not answer (decision 81). It asks for what came after their last word, and not for
 * "today": what one sold yesterday without a network would be missing from today's drawer just the same.
 */
export function silentQuestion({ since, count }: { since: string; count: number }, day: string): { question: string; no: string; yes: string } {
  const evening = closingDayAt(new Date(since));
  const when = `${evening === day ? "" : `el ${dayName(evening)} `}a las ${formatTimeMadrid(since)}`;
  const from = evening === day ? `desde las ${formatTimeMadrid(since)}` : `desde ${when}`;
  return count === 1
    ? { question: `La otra tablet no contesta ${from}. ¿Se ha usado después?`, no: "No, después no", yes: "Sí, se ha usado" }
    : { question: `Hay ${count} tablets que no contestan ${from}. ¿Se ha usado alguna después?`, no: "No, ninguna", yes: "Sí, se ha usado" };
}

/** After "Sí". */
export const switchOn = (count: number) => (count === 1 ? "Enciéndela para saber si cuadra." : "Enciéndelas para saber si cuadra.");

/** In Cierre, the month and the message: "falta el Bizum", or "sin comprobar: …" for anything else. */
export function notChecked({ missing, previous_day }: Why): string {
  if (missing.length === 1 && missing[0] === "bizum") return "falta el Bizum";
  const first = missing.find((m) => m !== "bizum");
  const reason = {
    card: "falta la tarjeta",
    takings: "falta el total",
    opening_float: "falta el dinero al abrir",
    previous_count: previous_day ? `no se sabe qué quedó el ${dayName(previous_day)}` : "no se sabe qué quedó antes",
    takings_of_one_day: "total de dos días",
    unsent_sales: "hay ventas sin enviar",
    unsent_entries: "una tablet tiene algo sin enviar",
    silent_tablet: "la otra tablet no contesta",
    sold_meanwhile: "se cobró mientras se contaba",
    counted_late: "se contó al día siguiente",
    no_connection: "sin conexión",
    bizum: "falta el Bizum",
  };
  return first ? `sin comprobar: ${reason[first]}` : "sin comprobar";
}

/** The sum as far as it goes, where only the Bizum is missing: no verdict and no colour. */
export function withoutBizum(expected: number, counted: number): string {
  return `Sin los Bizum debería haber ${formatEur(expected)}. Contado, ${formatEur(counted)}.`;
}

/** The sum that makes the result; null where there is none. */
export function drawerSum(s: Pick<CashSum, "opening_float" | "takings" | "card_total" | "bizum_total" | "cash_in" | "cash_out" | "expected">): Sum | null {
  const { opening_float, takings, card_total, bizum_total, expected } = s;
  if (opening_float === null || takings === null || card_total === null || bizum_total === null || expected === null) return null;
  const term = (label: string, sign: SumTerm["sign"], value: number): SumTerm => ({ label, sign, value: formatEur(value).replace(/\s€$/, "") });
  return {
    terms: [
      term("Al abrir", "", opening_float),
      term("Cobrado", "+", takings),
      term("Tarjeta", "−", card_total),
      term("Bizum", "−", bizum_total),
      term("Sacado", "−", s.cash_out),
      ...(s.cash_in > 0 ? [term("Metido", "+", s.cash_in)] : []),
    ],
    result: { label: "Debería haber", value: eurSigned(toCents(expected)).replace(/\s€$/, ""), unit: "€" },
  };
}

/** "Dinero": the six reasons, what goes out first. No two keys have the same name. `line`: under the keys, what belongs there. */
export const REASONS = [
  { direction: "out", reason: "supplier", label: "Proveedor", line: "Se paga a un proveedor con dinero de la tienda." },
  { direction: "out", reason: "expense", label: "Gasto o devolución", line: "Bolsas, limpieza, o dinero que se devuelve a un cliente." },
  { direction: "out", reason: "withdrawal", label: "Para el encargado", line: "Lo que se lleva durante el día." },
  { direction: "out", reason: "other", label: "Otra salida", line: "Cualquier otro dinero que sale." },
  { direction: "in", reason: "change_added", label: "Cambio", line: "Monedas o billetes que se añaden." },
  { direction: "in", reason: "other", label: "Otra entrada", line: "Cualquier otro dinero que entra." },
] as const;

export function reasonLabel(direction: "in" | "out", reason: string): string {
  return REASONS.find((r) => r.direction === direction && r.reason === reason)?.label ?? (direction === "out" ? "Otra salida" : "Otra entrada");
}

/** "500 €", "0,50 €" */
export const pieceName = (piece: number) => (piece >= 100 ? `${piece / 100} €` : `0,${String(piece).padStart(2, "0")} €`);

/** Over the pad: "¿Cuántos billetes de 50 €?", "¿Cuántas monedas de 2 €?" */
export const howMany = (piece: number) => `${piece >= 500 ? "¿Cuántos billetes" : "¿Cuántas monedas"} de ${pieceName(piece)}?`;

/** Under the result: what else it can be, only for the side it can explain. */
export function causes(status: "short" | "over", { scale, till }: { scale: boolean; till: boolean }): string {
  if (status === "short") {
    return `También puede ser un ticket sin cobrar, el datáfono cerrado a otra hora, un cambio de más o de menos${scale && !till ? ", o que el total de la balanza lleve también otro día" : ""}.`;
  }
  return `También puede ser el datáfono cerrado a otra hora, un cambio de más o de menos, o ${till ? "algo cobrado solo en la balanza" : "algo sin marcar en la balanza"}.`;
}
