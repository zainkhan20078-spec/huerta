import type { Sum, SumTerm } from "@/lib/admin/sum";
import { formatEur, toCents } from "@/lib/money";
import { WEEKDAY_NAMES_ES, weekdayOf } from "@/lib/time";
import { FITS_UP_TO, type CashSum } from "./cash";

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
        return "Hay ventas sin enviar.";
    }
  });
}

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
