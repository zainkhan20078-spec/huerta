import { formatInt, formatPriceNumber, toCents } from "@/lib/money";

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

/**
 * Where a price goes. `what`: "Sale" for one price, or "Los precios y las fotos nuevas salen" for a
 * publication. `list`: a list to key them in comes out (switch scale_price_list).
 */
export function reachSentence(shops: readonly ShopReach[], what = "Sale", list = false): string {
  const off = shops.filter((s) => !s.till);
  const on = shops.filter((s) => s.till);
  if (off.length === 0) return `${what} al momento en las ${formatInt(shops.length)} tiendas.`;
  const scales = onScales(off, on.length === 0);
  const tablets = on.length === 0 ? "" : `${what} al momento en ${on.length === 1 ? "la tablet de la tienda" : "las tablets de las tiendas"} ${names(on.map((s) => s.id))}. `;
  return `${tablets}${scales}${list ? " Al publicar sale la lista para ponerlos a mano." : ""}`;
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

