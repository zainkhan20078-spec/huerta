import { formatEur, toCents } from "@/lib/money";
import { formatTimeMadrid } from "@/lib/time";
import { FITS_UP_TO } from "./cash";
import { closingDayAt, shortDay } from "./closing-day";
import type { CashDay, CashMissing, CashResult } from "./types";

/**
 * The card and Bizum totals a shop typed, beside its own tickets (rpc typed_against_tickets). The drawer goes by what was typed,
 * so a total typed too high makes money that is missing disappear. It is said in plain figures, for the owner alone, with the
 * innocent reason: a ticket charged with the wrong key. Nobody is named and nothing is judged. Pure and client-safe.
 */

/** One version of a count. null: not known, or taken from the tickets. */
export interface TypedCount {
  count_id: string;
  day: string;
  made_at: string;
  voided: boolean;
  by_owner: boolean;
  card: number | null;
  card_tickets: number;
  bizum: number | null;
  bizum_tickets: number;
}

export interface TypedDifference {
  parts: Array<{ what: "card" | "bizum"; typed: number; tickets: number }>;
  /** What the drawer comes to as it was typed, and with the tickets' own totals; null: it cannot be checked. Cents. */
  now: number | null;
  withTickets: number | null;
  /** Tickets may still be on their way: then this can change, and is only said beside the drawer. */
  waiting: boolean;
}

type Day = CashResult & Pick<CashDay, "typed">;

/** Something of the shop's tablets has not arrived. */
const ON_THE_WAY: readonly CashMissing[] = ["unsent_sales", "unsent_entries", "silent_tablet"];
/** What says nothing against the figures themselves. Anything else (sold while counting, counted late, two days in one total) does. */
const NO_MATTER: readonly CashMissing[] = ["opening_float", "previous_count", "card", "bizum"];

function partsOf(t: TypedCount): TypedDifference["parts"] {
  const far = (typed: number | null, tickets: number): typed is number => typed !== null && Math.abs(toCents(typed) - toCents(tickets)) > FITS_UP_TO;
  return [
    ...(far(t.card, t.card_tickets) ? [{ what: "card" as const, typed: toCents(t.card), tickets: toCents(t.card_tickets) }] : []),
    ...(far(t.bizum, t.bizum_tickets) ? [{ what: "bizum" as const, typed: toCents(t.bizum), tickets: toCents(t.bizum_tickets) }] : []),
  ];
}

/** null: nothing to say. A shop whose scale sold too is not compared: what was paid by card there is in no ticket. Nor is a count the owner saved himself. */
export function typedDifference(day: Day): TypedDifference | null {
  if (day.status === "none" || day.takings_from !== "till") return null;
  const standing = day.typed?.find((t) => t.count_id === day.count_id);
  if (standing === undefined || standing.by_owner) return null;
  const waiting = day.missing.some((m) => ON_THE_WAY.includes(m));
  if (day.missing.some((m) => !ON_THE_WAY.includes(m) && !NO_MATTER.includes(m))) return null;
  const parts = partsOf(standing);
  if (parts.length === 0) return null;
  const now = day.difference === null ? null : toCents(day.difference);
  return { parts, now, withTickets: now === null ? null : now - parts.reduce((sum, p) => sum + p.typed - p.tickets, 0), waiting };
}

const eur = (cents: number) => formatEur(cents / 100);
const NAMES = { card: "Tarjeta", bizum: "Bizum" } as const;

function comes(cents: number, en: boolean): string {
  if (Math.abs(cents) <= FITS_UP_TO) return en ? "adds up" : "cuadra";
  if (en) return `is ${eur(Math.abs(cents))} ${cents < 0 ? "short" : "over"}`;
  return `${cents < 0 ? "faltan" : "sobran"} ${eur(Math.abs(cents))}`;
}

/** "Tarjeta: apuntado 150,00 €, en los tickets 100,00 €. Así el cajón cuadra; sin eso faltan 50,00 €. Puede ser …" */
export function typedSentence(d: TypedDifference, locale: "es" | "en" = "es"): string {
  const en = locale === "en";
  const parts = d.parts.map((p) =>
    en ? `${p.what === "card" ? "Card" : "Bizum"}: ${eur(p.typed)} typed, ${eur(p.tickets)} in the tickets.` : `${NAMES[p.what]}: apuntado ${eur(p.typed)}, en los tickets ${eur(p.tickets)}.`,
  );
  const [now, other] = [d.now === null ? null : comes(d.now, en), d.withTickets === null ? null : comes(d.withTickets, en)];
  const drawer =
    d.waiting || now === null || other === null
      ? []
      : now === other
        ? [en ? "The drawer comes to the same either way." : "El cajón sale igual de las dos maneras."]
        : [en ? `Like this the drawer ${now}; without it, it ${other}.` : `Así ${now === "cuadra" ? "el cajón cuadra" : `en el cajón ${now}`}; sin eso ${other}.`];
  const why = d.waiting
    ? en ? "Tickets may still be on their way, so this can change." : "Puede que falten tickets por llegar: esto aún puede cambiar."
    : en ? "It may be a ticket charged with the wrong key." : "Puede ser un ticket cobrado con la tecla equivocada.";
  return [...parts, ...drawer, why].join(" ");
}

/** For "Lo que ha ido saliendo": every time the shop typed a total its tickets do not have, also one that was changed afterwards. */
export function typedLines(day: Day & Pick<CashDay, "day">): string[] {
  if (day.status === "none" || day.takings_from !== "till" || day.missing.some((m) => !NO_MATTER.includes(m))) return [];
  let last = "";
  return (day.typed ?? []).flatMap((t) => {
    const said = t.by_owner ? "" : partsOf(t).map((p) => `${eur(p.typed)} ${p.what === "card" ? "de tarjeta" : "de Bizum"}, y en los tickets hay ${eur(p.tickets)}`).join("; ");
    const again = said === last;
    last = said;
    if (said === "" || again) return [];
    const on = closingDayAt(new Date(t.made_at));
    return [`${on === day.day ? "A" : `El ${shortDay(on)} a`} las ${formatTimeMadrid(t.made_at)} se apuntaron ${said}.`];
  });
}
