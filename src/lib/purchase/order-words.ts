import { CRATE_WORDS, formatCount, formatEur, formatInt, pluralWord } from "@/lib/money";
import { addDays, formatLongDayEs, formatTimeMadrid, madridToday, sayWhen, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
import { casesPhrase, coverSentences, shortDate } from "./words";
import type { OrderState, PurchaseRow, PurchaseView } from "./types";

/** The words of his order: whose figures these are, what moved since he wrote, and what a line says of itself. */

const list = new Intl.ListFormat("es-ES", { type: "conjunction" });
export const PRODUCT_WORDS = { one: "producto", other: "productos" } as const;

/** "de ayer a las 21:52", "de las 05:10", "del sábado 2 a las 21:52": when the order was last changed, seen from `today`. */
function since(updatedAt: string, today: string): string {
  const day = madridToday(new Date(updatedAt));
  const time = `a las ${formatTimeMadrid(updatedAt)}`;
  if (day === today) return `de hoy ${time}`;
  return day === addDays(today, -1) ? `de ayer ${time}` : `del ${shortDate(day)} ${time}`;
}

/** Whose order it is. null while he has written nothing. */
export function whoseSentence(order: OrderState, today: string): string | null {
  if (!order.writing || order.mine === 0) return null;
  if (order.allMine) return order.updatedAt === null ? "Es tu pedido. No cambia solo." : `Es tu pedido, ${since(order.updatedAt, today)}. No cambia solo.`;
  return `${order.mine === 1 ? "1 la has puesto tú" : `${formatInt(order.mine)} las has puesto tú`}. Las demás aún pueden cambiar.`;
}

export function savedSentence(updatedAt: string | null, today: string): string | null {
  return updatedAt === null ? null : `Guardado ${sayWhen(updatedAt, today)}.`;
}

/** "Ha cambiado el cálculo de Lechuga." */
export function changedNotice(marked: readonly string[]): string | null {
  if (marked.length === 0) return null;
  return `Ha cambiado el cálculo de ${marked.length < 4 ? list.format(marked) : formatCount(marked.length, PRODUCT_WORDS)}.`;
}

export const nowSays = (crates: number) => `Ahora ${crates === 1 ? "sale" : "salen"} ${formatInt(crates)}`;

/** "Calculado" only when every shop in the figure has sales. */
export const calculatedWord = (row: PurchaseRow) => (row.estimate?.estimated ? "Estimado" : "Calculado");

/** What stands on a line of his: amber when the calculation has moved, else where his number came from. null: not his. */
export function ownNote(row: PurchaseRow): { text: string; amber: boolean } | null {
  const own = row.own;
  if (!own || own.mine === null) return null;
  if (own.marked && own.calculated !== null) return { text: nowSays(own.calculated), amber: true };
  if (own.calculated === null) return own.mine > 0 ? { text: "Lo pusiste tú", amber: false } : null;
  return own.calculated === own.mine ? null : { text: `${calculatedWord(row)} ${formatInt(own.calculated)}`, amber: false };
}

export function keptToast(order: OrderState): string {
  return `El pedido se queda así: ${formatCount(order.total.products, PRODUCT_WORDS)}, ${casesPhrase(order.total.crates, order.total.packaged ?? 0)}.`;
}

/** "Última compra: 8 cajas, el lunes 21": what a product without a figure can go by. */
export function lastBoughtSentence(row: PurchaseRow): string {
  const last = row.own?.lastBought;
  if (!last) return "Sin compras apuntadas";
  return `Última compra: ${formatCount(last.crates, CRATE_WORDS)}${last.day === null ? "" : `, el ${shortDate(last.day)}`}`;
}

/** "del 3/12": a price of more than two weeks ago. */
export const oldPrice = (day: string) => `del ${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;

export const eurOf = (cents: number) => formatEur(cents / 100);

/** "47,78 €, a 1,33 €/kg" */
export function costSentence(row: PurchaseRow): string | null {
  const own = row.own;
  if (!own) return null;
  if (own.costPerUnit === null) return "Sin precio de compra";
  const per = `a ${formatEur(own.costPerUnit)}/${row.unit === "unit" ? "ud" : "kg"}${own.oldCostDay === null ? "" : `, ${oldPrice(own.oldCostDay)}`}`;
  return own.cents === null || row.crates === 0 ? per.charAt(0).toUpperCase() + per.slice(1) : `${eurOf(own.cents)}, ${per}`;
}

/** The head of the paper: whose order, the euros and the budget. */
export function paperOrderSentence(view: PurchaseView): string | null {
  const order = view.order;
  if (!order) return null;
  const parts: string[] = [];
  const whose = whoseSentence(order, view.today);
  // A sheet is read another day: the day in words.
  if (whose !== null) parts.push(order.allMine ? `Es tu pedido${order.updatedAt === null ? "" : `, del ${formatLongDayEs(madridToday(new Date(order.updatedAt)))} a las ${formatTimeMadrid(order.updatedAt)}`}.` : whose);
  if (order.money) {
    const { total, budget } = order;
    if (total.priced > 0) {
      parts.push(`${total.unpriced > 0 ? "Con precio, " : ""}${eurOf(total.cents)} a los precios de tu última compra${total.unpriced > 0 ? `; ${formatInt(total.unpriced)} ${pluralWord(total.unpriced, PRODUCT_WORDS)} sin precio` : ""}.`);
    }
    if (budget.amount !== null) parts.push(`Presupuesto ${formatEur(budget.amount)}.`);
  }
  return parts.length === 0 ? null : parts.join(" ");
}

export const PRICES_SENTENCE = "Los euros van a los precios de tu última compra, con IVA y recargo.";

/** Under the days: what of them the calculation puts into this order, in the shop's words. */
export function ownCountedCaption(view: PurchaseView): string {
  if (view.gaps.nothingKnown) return "Tu pedido habitual no cuenta ninguna fiesta.";
  const effect = view.countedDays.find((d) => d.date === view.day)?.weekdayEffect ?? null;
  const fiestas = [...new Set(view.countedDays.flatMap((d) => d.events.filter((e) => e.effects.length > 0).map((e) => e.name)))];
  const out: string[] = [];
  if (effect !== null) out.push(`El ${WEEKDAY_NAMES_ES[weekdayOf(view.day)]} se vende un ${effect.slice(1)} ${effect.startsWith("+") ? "más" : "menos"}.`);
  if (fiestas.length > 1) out.push("La fiesta más fuerte ya está contada.");
  else if (fiestas.length === 1) out.push(`${fiestas[0]} ya está contada.`);
  return out.length === 0 ? "Ninguna fiesta cambia esta compra." : out.join(" ");
}

/** The small print at the foot, while his order or its money show: what the figures rest on. */
export function orderSmallPrint(view: PurchaseView): string[] {
  const out = [...coverSentences(view)];
  if (view.order?.writing && view.skipped > 0) {
    out[out.length - 1] = `${formatCount(view.skipped, PRODUCT_WORDS)} sin ventas apuntadas en 7 días ni pedido habitual no ${view.skipped === 1 ? "tiene" : "tienen"} cifra: se ${view.skipped === 1 ? "pide" : "piden"} buscándolos.`;
  }
  return [...(view.order?.money ? [PRICES_SENTENCE] : []), ...out];
}

/** Nothing to show and nothing written: a new installation. */
export const NOTHING_YET = "Todavía no hay ventas ni facturas. Busca un producto y pon tus cajas.";

/** Some figure, calculated or his: without one there is no sum to show, and no 0. */
export const hasFigures = (view: PurchaseView) => !view.order?.writing || view.rows.some((r) => r.own?.calculated !== null || r.own?.mine !== null);

/** What was not saved, and why: its switch is off (DECISIONS 95). */
export function droppedSentence(parts: readonly ("lines" | "budget")[]): string | null {
  if (parts.length === 0) return null;
  const said = parts.map((part) => (part === "budget" ? "El presupuesto no se ha guardado: «Presupuesto del pedido» está apagado en Funciones." : "Las cajas no se han guardado: «Tu pedido» está apagado en Funciones."));
  return said.join(" ");
}
