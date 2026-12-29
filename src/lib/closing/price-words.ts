import type { ChangedPrice, ScalePriceStatus } from "@/lib/closing/types";
import { formatCount, formatInt, formatPriceNumber, toCents } from "@/lib/money";
import { scaleAgainstTill, scaleOfferSentence, UNSCALABLE } from "@/lib/offer-text";
import { byShelfCode } from "@/lib/names";
import { whenText } from "@/lib/pos/pending-words";
import { addDays, formatDateMadrid, formatLongDayEs, formatTimeMadrid, madridToday, sayWhen } from "@/lib/time";
import { cameBack, noPriceBefore, viewOf, type Doubt, type PriceView } from "./prices";

/**
 * What the owner reads about where a new price goes. Huerta only knows its own tablets: no text here
 * ever says that a shop's scale was changed, read or sent something.
 */

export const SIGN_SENTENCE = "Cambia también el cartel.";

/** From this change, up or down, a price is said out loud before it goes out. */
export const BIG_CHANGE_PERCENT = 30;

export interface ShopReach {
  id: number;
  /** false: the shop's till is off and it sells on its own scale. */
  till: boolean;
}

function names(ids: readonly number[]): string {
  return ids.length === 1 ? `${ids[0]}` : `${ids.slice(0, -1).join(", ")} y ${ids[ids.length - 1]}`;
}

/** "La Tienda 3 cobra en su balanza: la balanza no cambia sola." */
function onScales(off: readonly ShopReach[], all: boolean): string {
  if (all) return `Las ${formatInt(off.length)} tiendas cobran en su balanza: las balanzas no cambian solas.`;
  return off.length === 1
    ? `La Tienda ${off[0].id} cobra en su balanza: la balanza no cambia sola.`
    : `Las tiendas ${names(off.map((s) => s.id))} cobran en su balanza: las balanzas no cambian solas.`;
}

/** From so many prices on, the dialog says how many there are to key in. */
const MANY_PRICES = 10;

/**
 * Where a price goes. `what`: "Sale" for one price, or "Los precios y las fotos nuevas salen" for a
 * publication. `list`: a list to key them in comes out (switch scale_price_list).
 */
export function reachSentence(shops: readonly ShopReach[], what = "Sale", list = false, prices = 0): string {
  const off = shops.filter((s) => !s.till);
  const on = shops.filter((s) => s.till);
  if (off.length === 0) return `${what} al momento en las ${formatInt(shops.length)} tiendas.`;
  const scales = onScales(off, on.length === 0);
  const tablets = on.length === 0 ? "" : `${what} al momento en ${on.length === 1 ? "la tablet de la tienda" : "las tablets de las tiendas"} ${names(on.map((s) => s.id))}. `;
  const many = prices >= MANY_PRICES ? `: ${formatInt(prices)} precios en cada balanza` : "";
  return `${tablets}${scales}${list ? ` Al publicar sale la lista para ponerlos a mano${many}.` : ""}`;
}

export interface PriceChange {
  name: string;
  from: number;
  to: number;
}

/** Those that move BIG_CHANGE_PERCENT or more, in exact cents. */
export function bigPriceChanges<T extends PriceChange>(changes: readonly T[]): T[] {
  return changes.filter((c) => toCents(c.from) > 0 && Math.abs(toCents(c.to) - toCents(c.from)) * 100 >= BIG_CHANGE_PERCENT * toCents(c.from));
}

const percent = ({ from, to }: PriceChange) => {
  const moved = Math.round(((toCents(to) - toCents(from)) * 100) / toCents(from));
  return `${moved < 0 ? "−" : "+"}${formatInt(Math.abs(moved))} %`;
};

/** "Cambia un 30 % o más: de 23,90 a 2,39 €/kg (−90 %)." */
export function bigChangeSentence(change: PriceChange): string {
  return `Cambia un ${BIG_CHANGE_PERCENT} % o más: de ${formatPriceNumber(change.from)} a ${formatPriceNumber(change.to)} €/kg (${percent(change)}).`;
}

/** The publish dialog's line: "Cambian un 30 % o más: Tomate Daniela, de 2,39 a 23,90 €/kg (+900 %)." */
export function bigChangesSentence(changes: readonly PriceChange[]): string {
  const each = changes.map((c) => `${c.name}, de ${formatPriceNumber(c.from)} a ${formatPriceNumber(c.to)} €/kg (${percent(c)})`);
  return `${changes.length === 1 ? "Cambia" : "Cambian"} un ${BIG_CHANGE_PERCENT} % o más: ${each.join("; ")}.`;
}

/** "Precio cambiado: Tomate Daniela, 2,39 €/kg" */
export function changedMessage(name: string, price: number): string {
  return `Precio cambiado: ${name}, ${formatPriceNumber(price)} €/kg`;
}


// ---- The list itself, on the tablet and on the owner's screens ----------------------------------

export const LIST_TITLE = "Precios nuevos para la balanza";
export const DONE_KEY = "Ya están puestos";
export const HOW_TO = ["Pon cada precio a mano en la balanza. Si hay más de una, en todas.", "Huerta no cambia ninguna balanza."] as const;
export const OFFER_HOW_TO = "Para una oferta, mira en tu balanza cómo se pone un precio a partir de varias unidades.";
export const NONE_NEW = "No hay precios nuevos.";
export const NEVER_USED = "Cuando el encargado publique precios, salen aquí.";
export const NO_LIST_YET = "Sin lista todavía. Reintentando…";
export const NOT_STORED = "No se pudo guardar en la tablet. La lista sigue aquí: toca «Ya están puestos» otra vez.";
export const UNDONE = "Deshecho: la lista sigue sin confirmar.";
export const TOO_LATE = "Ya está guardado: no se puede deshacer.";

const PRICE_WORDS = { one: "precio", other: "precios" };
const unitWords = (units: number) => `${formatInt(units)} ${units === 1 ? "unidad" : "unidades"}`;
const price = formatPriceNumber;

export function tickedLine(ticked: number, all: number): string {
  if (ticked === 0) return "Toca una fila para marcarla.";
  if (ticked === all) return all === 1 ? "Marcado." : `Los ${formatInt(all)} marcados.`;
  return `${formatInt(ticked)} de ${formatInt(all)} marcados.`;
}

export function sinceLine(since: string, now: Date): string {
  return `desde ${whenText(new Date(since), now)}`;
}

export function offlineLine(at: string, now: Date): string {
  const when = new Date(at);
  const listOf = madridToday(when) === madridToday(now) ? `de las ${formatTimeMadrid(when)}` : `de ${whenText(when, now)}`;
  return `Sin conexión: la lista es ${listOf}. Puede haber precios más nuevos.`;
}

export function confirmedLine(at: string, now: Date, mine: boolean): string {
  return `${mine ? "Estos" : "Los últimos"} se confirmaron ${whenText(new Date(at), now)}.`;
}

export function savedToast(prices: number, offline: boolean): string {
  return `Apuntado: ${formatCount(prices, PRICE_WORDS)} ${prices === 1 ? "puesto" : "puestos"}.${offline ? " Se envía cuando vuelva la conexión." : ""}`;
}

/** Under a product's name; null = nothing to add. `shopConfirmed`: this shop has confirmed prices before. */
export function newHereLine(row: ChangedPrice, shopConfirmed: boolean): string | null {
  // Huerta only knows that nobody here has said a price for it, not that the scale has never had it.
  return shopConfirmed && noPriceBefore(row) ? "Sin precio anterior aquí. Quizá haya que darlo de alta en la balanza." : null;
}

export function changedUnderYou(row: ChangedPrice, was: number | null): string {
  const now = row.price_per_kg ?? row.unit_price;
  return was === null || was === now ? "Ha cambiado la oferta." : `Ha cambiado: ponía ${price(was)}.`;
}

export function cameBackLine(row: ChangedPrice): string {
  const now = price(row.price_per_kg ?? row.unit_price ?? 0);
  return `Cambió y ha vuelto a ${now}. Comprueba que la balanza pone ${now}.`;
}

export const stillAt = (value: number) => `sigue a ${price(value)}`;

/** What a row says of its offer besides the figures. */
export function offerNote(offer: NonNullable<PriceView["offer"]>): string {
  if (offer.kind === "impossible") return UNSCALABLE;
  if (offer.kind === "ended") return `Quita la oferta: desde ${unitWords(offer.units)}, a ${price(offer.perCents / 100)} €.`;
  return offer.key ? scaleOfferSentence(offer.offer) : `La oferta sigue: desde ${formatInt(offer.offer.units)}, a ${price(offer.offer.perCents / 100)} €/ud.`;
}

/** A row, read aloud. */
export function rowName(row: ChangedPrice, notes: readonly string[]): string {
  const view = viewOf(row);
  const figure = view.key ? `ahora ${price(view.price)} €/${view.unit}, ${view.before === null ? "sin precio anterior" : `antes ${price(view.before)}`}` : `${stillAt(view.price)} €/${view.unit}`;
  const offer = view.offer?.kind === "set" && view.offer.key ? `desde ${unitWords(view.offer.offer.units)}, ${price(view.offer.offer.perCents / 100)} € cada una` : null;
  return [row.name, row.code === null ? null : `código ${row.code}`, figure, offer, ...notes].filter((part) => part !== null).join(", ");
}

const named = new Intl.ListFormat("es-ES", { type: "conjunction" });
const NAMED = 3;
const namesOf = (rows: readonly ChangedPrice[]) =>
  rows.length > NAMED ? `, entre ellos ${named.format(rows.slice(0, NAMED).map((r) => r.name))}` : `: ${named.format(rows.map((r) => r.name))}`;
const nowOf = (r: ChangedPrice) => `${price(r.price_per_kg ?? r.unit_price ?? 0)} €/${r.price_per_kg === null ? "ud" : "kg"}`;
const each = (rows: readonly ChangedPrice[], word: string) => {
  const list = rows.slice(0, NAMED).map((r) => `${r.name}, ${word}${nowOf(r)}`).join("; ");
  return rows.length > NAMED ? `${list}; y ${formatInt(rows.length - NAMED)} más` : list;
};

/** What "Ya están puestos" asks, and the answer that says yes. `all`: the rows on screen. */
export function doubtWords(doubt: Doubt, all: number): { question: string; yes: string } {
  const yes = all === 1 ? "Sí, está puesto" : "Sí, todos puestos";
  if (doubt.kind === "unticked") {
    const n = doubt.rows.length;
    const question = n === 1 ? `Queda 1 sin marcar${namesOf(doubt.rows)}. ¿Está puesto también?` : `Quedan ${formatInt(n)} sin marcar${namesOf(doubt.rows)}. ¿Están puestos también?`;
    return { question, yes };
  }
  const { changed, added, back } = doubt;
  const sentences = [
    changed.length > 0 && `${changed.length === 1 ? "Ha cambiado 1 precio" : `Han cambiado ${formatInt(changed.length)} precios`} mientras los ponías: ${each(changed, "ahora ")}.`,
    added.length > 0 && `${added.length === 1 ? "Ha llegado 1 precio nuevo" : `Han llegado ${formatInt(added.length)} precios nuevos`}: ${each(added, "")}.`,
    ...back.slice(0, NAMED).map((r) => `${r.name} cambió y ha vuelto a ${nowOf(r)}.`),
    back.length > NAMED && `Otros ${formatInt(back.length - NAMED)} también han vuelto al precio de antes.`,
  ].filter((s): s is string => s !== false);
  return { question: `${sentences.join(" ")} ${changed.length + added.length + back.length === 1 ? "¿Está puesto?" : "¿Están puestos?"}`, yes };
}

// ---- The owner's screens ------------------------------------------------------------------------

export const OWNER_TITLE = "Precios nuevos para las balanzas";
/** The section on "Descarga y precios": the way from Resumen. */
export const SCALE_LISTS_ID = "precios-balanzas";
export const OWNER_INTRO = "Las balanzas no cambian solas: cada tienda los pone a mano y lo dice en su tablet.";
export const RESUMEN_TITLE = "Precios para las balanzas";
export const UNREAD = "No se ha podido leer qué tiendas han confirmado.";
export const COPY_KEY = "Copiar la lista";
export const COPY_FAILED = "No se pudo copiar. Mantén el dedo sobre la lista.";
export const copiedToast = (prices: number) => `Lista copiada: ${formatCount(prices, PRICE_WORDS)}`;

export type ShopStatus = ScalePriceStatus[number];

/** The oldest of them: since when a scale may be wrong. */
export const oldestSince = (prices: readonly ChangedPrice[]): string => prices.reduce((first, p) => (Date.parse(p.since) < Date.parse(first) ? p.since : first), prices[0].since);

const confirmedToday = (status: ShopStatus, now: Date): string | null =>
  status.confirmed_at !== null && madridToday(new Date(status.confirmed_at)) === madridToday(now) ? status.confirmed_at : null;

/** Worth a line: something to confirm, or confirmed today. */
export const speaksToday = (status: ShopStatus, now: Date): boolean => status.prices.length > 0 || confirmedToday(status, now) !== null;

/** "Tienda 3", "Tiendas 1 y 3", or their own names. */
export function shopsNamed(names: readonly string[]): string {
  const numbers = names.flatMap((name) => /^Tienda (\d+)$/.exec(name)?.[1] ?? []);
  return names.length > 1 && numbers.length === names.length ? `Tiendas ${named.format(numbers)}` : named.format(names);
}

/** "Tienda 3: 4 sin confirmar, desde hoy a las 07:40." `status` must speak today. */
export function ownerLine(names: readonly string[], status: ShopStatus, now: Date): string {
  const who = shopsNamed(names);
  const n = status.prices.length;
  if (n === 0) return `${who}: confirmado ${whenText(new Date(status.confirmed_at!), now)}.`;
  const today = confirmedToday(status, now);
  const since = sinceLine(oldestSince(status.prices), now);
  const older =
    status.unchecked === 0
      ? ""
      : ` ${status.unchecked === 1 ? "Otro precio no se ha comparado" : `Otros ${formatInt(status.unchecked)} no se han comparado`} nunca con ${names.length === 1 ? "su balanza" : "sus balanzas"}.`;
  const late = status.overdue ? " Puede estar vendiendo a los precios de antes." : "";
  if (status.confirmed_at === null) {
    return `${who}: aún no ${names.length === 1 ? "ha" : "han"} confirmado ninguno. ${formatCount(n, { one: "nuevo", other: "nuevos" })}, ${since}.${older}${late}`;
  }
  const before = today === null ? "" : ` Los de antes, confirmados ${whenText(new Date(today), now)}.`;
  return `${who}: ${formatInt(n)} sin confirmar, ${since}.${before}${older}${late}`;
}

/** Resumen: "Tienda 3: 4 sin confirmar desde las 07:40" / "…desde ayer" / "Tienda 3: confirmado a las 09:05". */
export function resumenLine(name: string, status: ShopStatus, now: Date): string {
  if (status.prices.length === 0) return `${name}: confirmado ${sayWhen(status.confirmed_at!, madridToday(now))}`;
  const since = new Date(oldestSince(status.prices));
  const day = madridToday(since);
  const today = madridToday(now);
  const from = day === today ? `las ${formatTimeMadrid(since)}` : day === addDays(today, -1) ? "ayer" : `el ${formatDateMadrid(since).slice(0, 5)}`;
  return `${name}: ${formatInt(status.prices.length)} sin confirmar desde ${from}`;
}

function copiedRow(row: ChangedPrice, shopConfirmed: boolean): string {
  const view = viewOf(row);
  const name = row.code === null ? row.name : `${row.code} ${row.name}`;
  const why = cameBack(row)
    ? " (cambió y ha vuelto: compruébalo)"
    : view.before !== null
      ? ` (antes ${price(view.before)})`
      : shopConfirmed && noPriceBefore(row)
        ? " (sin precio anterior)"
        : "";
  const main = view.key ? `${price(view.price)} €/${view.unit}${why}` : `${stillAt(view.price)} €/${view.unit}`;
  const { offer } = view;
  if (offer === null) return `${name}: ${main}`;
  if (offer.kind !== "set") return `${name}: ${main}. ${offerNote(offer)}`;
  const set = `desde ${unitWords(offer.offer.units)}, ${price(offer.offer.perCents / 100)} € cada una`;
  return `${name}: ${main}. ${offer.key ? `D${set.slice(1)}${offer.isNew ? " (nuevo)" : ""}` : `La oferta sigue: ${set}`}`;
}

/** What "Copiar la lista" puts on the clipboard: the new price first, for whoever only glances at it. */
export function copiedList(status: ShopStatus, now: Date): string {
  return [
    `${LIST_TITLE}, ${formatLongDayEs(madridToday(now))}`,
    ...[...status.prices].sort(byShelfCode).map((row) => copiedRow(row, status.confirmed_at !== null)),
    `Ponlos a mano en todas las balanzas. Después toca «${DONE_KEY}» en la tablet.`,
  ].join("\n");
}

/** Under the owner's table: how to read it, and where scale and tablet charge differently. */
export function tableFoot(prices: readonly ChangedPrice[]): string {
  if (!prices.some((p) => p.price_per_kg === null)) return "Precios por kilo.";
  const differ = prices.flatMap((p) => {
    if (p.unit_price === null || p.offer_units === null || p.offer_price === null) return [];
    const words = scaleAgainstTill(p.unit_price, p.offer_units, p.offer_price);
    return words === null ? [] : [`${p.name}: ${words}.`];
  });
  return ["Por kilo, salvo donde pone «la unidad».", ...differ].join(" ");
}
