import { formatEur, toCents } from "@/lib/money";
import { addDays, formatTimeMadrid } from "@/lib/time";
import { FITS_UP_TO } from "./cash";
import { closingDayAt, shortDay } from "./closing-day";
import type { CashDay, CashMissing, CashResult } from "./types";

/**
 * What a shop typed, beside what Huerta knows of it (rpc typed_against_tickets): the card and Bizum totals beside its own tickets,
 * the opening money beside what the evening before left. The drawer goes by what was typed, so a figure typed wrong can make money
 * that is missing disappear. It is said in plain figures, for the owner alone, with what may be behind it. Nobody is named and
 * nothing is judged. Pure and client-safe.
 */

/** One version of a count. null: not known, or not typed by anybody. */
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
  /** What the shop's scale sold that day. Its card payments are in no ticket. */
  scale: number | null;
  opening: number | null;
  /** What the evening before left, with what was put in or taken out since, and which evening that was. */
  opening_left: number | null;
  opening_day: string | null;
}

type What = "card" | "bizum" | "opening";
interface Part {
  what: What;
  typed: number;
  /** What the tickets come to, or the evening before left. */
  known: number;
}

/** Cents. */
export interface TypedDifference {
  parts: Part[];
  /** How much more was typed than is known, less what the scale can explain. */
  sum: number;
  scale: number;
  /** The evening the opening money comes from; null: the night before. */
  since: string | null;
  /** What the drawer comes to as it was typed, and with what is known; null: it cannot be checked. */
  now: number | null;
  without: number | null;
  /** Tickets may still be on their way: then this can change, and is only said beside the drawer. */
  waiting: boolean;
}

type Day = CashResult & Pick<CashDay, "typed">;
type Counted = Exclude<CashResult, { status: "none" }>;

/** Something of the shop's tablets has not arrived. */
const ON_THE_WAY: readonly CashMissing[] = ["unsent_sales", "unsent_entries", "silent_tablet"];
/** What says nothing against the tickets. Anything else (sold while counting, counted late, two days in one total) does. */
const NO_MATTER: readonly CashMissing[] = ["opening_float", "previous_count", "card", "bizum"];

const onTheWay = (day: Counted) => day.missing.some((m) => ON_THE_WAY.includes(m));
/** Whether the tickets can be held against what was typed: never in a shop that sold on its scale alone. */
const byTickets = (day: Counted) => (day.takings_from === "till" || day.takings_from === "both") && !day.missing.some((m) => !ON_THE_WAY.includes(m) && !NO_MATTER.includes(m));

/** `all`: the versions of that day. A figure the owner has saved himself stays his, whoever saves the count again. */
function partsOf(t: TypedCount, tickets: boolean, all: readonly TypedCount[]): Part[] {
  const part = (what: What, typed: number | null, known: number | null): Part[] =>
    typed === null || known === null || Math.abs(toCents(typed) - toCents(known)) <= FITS_UP_TO || all.some((o) => o.by_owner && !o.voided && o[what] === typed && Date.parse(o.made_at) < Date.parse(t.made_at))
      ? []
      : [{ what, typed: toCents(typed), known: toCents(known) }];
  const paid = tickets ? [...part("card", t.card, t.card_tickets), ...part("bizum", t.bizum, t.bizum_tickets)] : [];
  // More than the tickets have may have been paid at the scale, up to all it sold.
  const over = paid.filter((p) => p.typed > p.known);
  const explained = overBy(over) - toCents(t.scale ?? 0) <= FITS_UP_TO;
  return [...part("opening", t.opening, t.opening_left), ...(explained ? paid.filter((p) => p.typed < p.known) : paid)];
}
const overBy = (parts: readonly Part[]) => parts.reduce((sum, p) => sum + p.typed - p.known, 0);

/** null: nothing to say. Never of a count the owner saved himself. */
export function typedDifference(day: Day): TypedDifference | null {
  if (day.status === "none") return null;
  const standing = day.typed?.find((t) => t.count_id === day.count_id);
  if (standing === undefined || standing.by_owner) return null;
  const parts = partsOf(standing, byTickets(day), day.typed ?? []);
  if (parts.length === 0) return null;
  const paid = parts.filter((p) => p.what !== "opening");
  const over = paid.filter((p) => p.typed > p.known);
  const scale = over.length > 0 ? toCents(standing.scale ?? 0) : 0;
  // A card total too high and an opening too low both make the drawer fit when it is short.
  const sum = overBy(paid) - scale - overBy(parts.filter((p) => p.what === "opening"));
  const now = day.difference === null ? null : toCents(day.difference);
  const since = standing.opening_day !== null && standing.opening_day < addDays(standing.day, -1) ? standing.opening_day : null;
  return { parts, sum, scale, since, now, without: now === null ? null : now - sum, waiting: paid.length > 0 && onTheWay(day) };
}

/** What is said away from the drawer itself, in "Por revisar", Resumen and the night message: nothing that tickets on their way can still change. */
export function typedToTell(day: Day): TypedDifference | null {
  const d = typedDifference(day);
  if (d === null || !d.waiting) return d;
  const parts = d.parts.filter((p) => p.what === "opening");
  return parts.length === 0 ? null : { ...d, parts, sum: -overBy(parts), scale: 0, now: null, without: null, waiting: false };
}

const eur = (cents: number) => formatEur(cents / 100);
const NAMES = { es: { card: "Tarjeta", bizum: "Bizum", opening: "Para abrir" }, en: { card: "Card", bizum: "Bizum", opening: "Opening money" } } as const;

function comes(cents: number, en: boolean, atLeast = false): string {
  if (Math.abs(cents) <= FITS_UP_TO) return en ? "adds up" : "cuadra";
  if (en) return `is ${atLeast ? "at least " : ""}${eur(Math.abs(cents))} ${cents < 0 ? "short" : "over"}`;
  return `${cents < 0 ? "faltan" : "sobran"} ${atLeast ? "al menos " : ""}${eur(Math.abs(cents))}`;
}

/** "Tarjeta: apuntado 150,00 €, en los tickets 100,00 €. Así el cajón cuadra; sin eso faltan 50,00 €. Puede ser …" */
export function typedSentence(d: TypedDifference, locale: "es" | "en" = "es"): string {
  const en = locale === "en";
  const parts = d.parts.map((p) => {
    const typed = `${NAMES[locale][p.what]}: ${en ? `${eur(p.typed)} typed` : `apuntado ${eur(p.typed)}`}`;
    if (p.what !== "opening") return `${typed}, ${en ? `${eur(p.known)} in the tickets` : `en los tickets ${eur(p.known)}`}.`;
    if (en) return `${typed}, ${eur(p.known)} left ${d.since === null ? "the night before" : `on ${d.since}`}.`;
    return `${typed}, ${d.since === null ? "la noche anterior" : `el ${shortDay(d.since)}`} quedaron ${eur(p.known)}.`;
  });
  const scale = d.scale > 0 ? [en ? `The scale sold ${eur(d.scale)}.` : `En la balanza se vendieron ${eur(d.scale)}.`] : [];
  const [now, other] = [d.now === null ? null : comes(d.now, en), d.without === null ? null : comes(d.without, en, d.scale > 0 && d.without < 0)];
  const drawer =
    d.waiting || now === null || other === null
      ? []
      : now === other
        ? [en ? "The drawer comes to the same either way." : "El cajón sale igual de las dos maneras."]
        : [en ? `Like this the drawer ${now}; without it, it ${other}.` : `Así ${now === "cuadra" ? "el cajón cuadra" : `en el cajón ${now}`}; sin eso ${other}.`];
  return [...parts, ...scale, ...drawer, ...whys(d, en)].join(" ");
}

/** What may be behind it. Only possibilities. */
function whys({ parts, waiting }: TypedDifference, en: boolean): string[] {
  if (waiting) return [en ? "Tickets may still be on their way, so this can change." : "Puede que falten tickets por llegar: esto aún puede cambiar."];
  const opening = parts.find((p) => p.what === "opening");
  return [
    ...(parts.some((p) => p.what !== "opening")
      ? [en ? "It may be a wrong key, a refund on the terminal or a sale on the scale." : "Puede ser una tecla equivocada, una devolución en el datáfono o una venta en la balanza."]
      : []),
    ...(opening === undefined
      ? []
      : opening.typed < opening.known
        ? [en ? "Somebody may have taken money out without noting it, or it was noted after the count." : "Puede que alguien sacara dinero sin apuntarlo, o que se apuntara después de contar."]
        : [en ? "Somebody may have put money in without noting it." : "Puede que alguien metiera dinero sin apuntarlo."]),
  ];
}

/** For "Lo que ha ido saliendo": every time the shop typed a figure that is not what is known, also one that was changed afterwards. */
export function typedLines(day: Day & Pick<CashDay, "day">): string[] {
  if (day.status === "none") return [];
  const tickets = byTickets(day) && !onTheWay(day);
  let last = "";
  return (day.typed ?? []).flatMap((t) => {
    const before = t.opening_day !== null && t.opening_day < addDays(t.day, -1) ? `el ${shortDay(t.opening_day)}` : "la noche anterior";
    const words = (p: Part) =>
      p.what === "opening" ? `${eur(p.typed)} para abrir, y ${before} quedaron ${eur(p.known)}` : `${eur(p.typed)} ${p.what === "card" ? "de tarjeta" : "de Bizum"}, y en los tickets hay ${eur(p.known)}`;
    const said = t.by_owner ? "" : partsOf(t, tickets, day.typed ?? []).map(words).join("; ");
    const again = said === last;
    last = said;
    if (said === "" || again) return [];
    const on = closingDayAt(new Date(t.made_at));
    return [`${on === day.day ? "A" : `El ${shortDay(on)} a`} las ${formatTimeMadrid(t.made_at)} se apuntaron ${said}.`];
  });
}
