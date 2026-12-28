import { eur, figure, kg } from "@/lib/admin/figures";
import { shopsObject, shortShops, theOthers, theShops, totalOf } from "@/lib/admin/shop-words";
import { signedTerm, type Sum, type SumTerm } from "@/lib/admin/sum";
import { closureReason } from "@/lib/calendar-names";
import { NOT_OPENED_NAME } from "@/lib/closing-days";
import { formatCount, formatPercentWhole } from "@/lib/money";
import { REPORT_TIME, type DayCloseShop, type DayCloseView, type Source } from "./types";

/**
 * What the day close concludes, in the shop's words: the sentence under the title, the day as
 * two sums and the small print. It only speaks for the records: nobody counted the produce, and
 * money has no second record, so nothing here says "al céntimo".
 */

const TICKET_WORDS = { one: "ticket", other: "tickets" } as const;

const named = (shops: readonly DayCloseShop[]) => shops.map((s) => s.name);

export interface Verdict {
  /** "ok" gets the check, "warn" the triangle, "none" neither (nothing was there to check). */
  tone: "ok" | "warn" | "none";
  text: string;
}

/** Every shop closed and nothing moved: there is nothing to add up. */
export function isQuietClosedDay(view: DayCloseView): boolean {
  return (
    view.shops.every((s) => s.state === "closed") &&
    view.products.every((p) => p.shops.every((f) => f.received === 0 && f.transferIn === 0 && f.transferOut === 0 && f.sold === 0 && f.waste === 0 && Object.keys(f.other).length === 0))
  );
}

/** "Cerrado por Navidad." */
export function closedSentence(shops: readonly DayCloseShop[]): string {
  const names = shops.flatMap((s) => (s.closure === null ? [] : [s.closure]));
  const calendar = names.find((name) => name !== NOT_OPENED_NAME);
  if (calendar !== undefined) return `Cerrado por ${closureReason(calendar)}.`;
  return names.length === 0 ? "Cerrado." : "Ninguna tienda abrió.";
}

/** "La 2 no abrió." and "La 3 estaba cerrada.": why each shop that was shut was. */
function closedParts(closed: readonly DayCloseShop[]): string[] {
  const marked = closed.filter((s) => s.closure === NOT_OPENED_NAME);
  const off = closed.filter((s) => !marked.includes(s));
  return [
    ...(off.length > 0 ? [`${theOthers(named(off))} ${off.length === 1 ? "estaba cerrada" : "estaban cerradas"}.`] : []),
    ...(marked.length > 0 ? [`${theOthers(named(marked))} no ${marked.length === 1 ? "abrió" : "abrieron"}.`] : []),
  ];
}

const SOURCE_SUBJECT: Record<Source | "sum", string> = {
  sold: "Las ventas",
  received: "Las descargas",
  transferIn: "Los traspasos",
  transferOut: "Los traspasos",
  sum: "Las cuentas",
};

/** "Las ventas no cuadran en la Tienda 2: no coinciden 0,450 kg." */
function differenceSentences(view: DayCloseView): string[] {
  const found: Array<{ subject: string; shop: number; grams: number }> = [];
  for (const product of view.products) {
    product.shops.forEach((f, shop) => {
      const gaps = product.gaps.filter((g) => g.shopIndex === shop);
      for (const g of gaps) found.push({ subject: SOURCE_SUBJECT[g.source], shop, grams: Math.abs(g.records - g.ledger) });
      if (gaps.length === 0 && view.shops[shop].salesKnown && f.difference !== 0) found.push({ subject: SOURCE_SUBJECT.sum, shop, grams: Math.abs(f.difference) });
    });
  }
  const where = (indexes: Iterable<number>) => shopsObject(named([...new Set(indexes)].sort((a, b) => a - b).map((i) => view.shops[i])));
  const sentences: string[] = [];
  if (found.length > 0) {
    const subjects = new Set(found.map((d) => d.subject));
    const shops = found.map((d) => d.shop);
    sentences.push(
      subjects.size === 1
        ? `${found[0].subject} no cuadran en ${where(shops)}: no coinciden ${kg(found.reduce((acc, d) => acc + d.grams, 0))} kg.`
        : `El día no cuadra en ${where(shops)}: hay ${formatCount(found.length, { one: "diferencia", other: "diferencias" })}.`,
    );
  }
  for (const m of view.checks.moneyGaps) {
    sentences.push(`Los cobros no coinciden con las ventas en ${where([m.shopIndex])}: ${eur(Math.abs(m.paidCents - m.revenueCents))} € de diferencia.`);
  }
  return sentences;
}

/** Does the day add up? `asOf`: the time of the figures, said while the day is still open. */
export function dayVerdict(view: DayCloseView, asOf: string): Verdict {
  const { shops } = view;
  if (isQuietClosedDay(view)) return { tone: "none", text: `${closedSentence(shops)} No hay nada que cuadrar.` };

  const waiting = shops.filter((s) => s.state === "not_yet" && s.verdict !== "unbalanced");
  const unchecked = shops.filter((s) => s.verdict === "unchecked");
  // Records that add up say nothing about stock nobody knows: those shops are named apart.
  const hidden = shops.filter((s, i) => s.verdict !== "unchecked" && view.kilos.shops[i].unknownStock > 0);
  const restarted = hidden.filter((s) => s.restarted);
  const unknown = hidden.filter((s) => !s.restarted);
  const balanced = shops.filter((s) => s.verdict === "balanced" && s.state !== "closed" && s.state !== "not_yet" && !hidden.includes(s));
  const closed = shops.filter((s) => s.state === "closed");
  const parts = differenceSentences(view);
  const differs = parts.length > 0;

  if (balanced.length > 0) {
    // The short form stands for every shop: not while one's stock is unknown.
    const everyOpenShop = balanced.length === shops.length - closed.length && !differs && hidden.length === 0;
    const verb = balanced.length === 1 ? "cuadra" : "cuadran";
    parts.push(everyOpenShop ? "Cuadra al gramo, según lo registrado." : `${theShops(named(balanced))} ${verb} al gramo, según lo registrado.`);
  }
  if (unchecked.length === shops.length) parts.push("No se puede comprobar: ninguna tienda tiene ventas por producto ese día.");
  else if (unchecked.length > 0) parts.push(`${theOthers(named(unchecked))} no se ${unchecked.length === 1 ? "puede" : "pueden"} comprobar.`);

  if (waiting.length === shops.length) parts.push("Todavía no hay ventas hoy.");
  else if (waiting.length > 0) parts.push(`${theOthers(named(waiting))} todavía no ${waiting.length === 1 ? "ha" : "han"} vendido nada.`);

  if (closed.length > 0) parts.push(...(closed.length === shops.length ? [closedSentence(closed)] : closedParts(closed)));
  if (unknown.length === shops.length) parts.push("No se sabe el stock de ninguna tienda.");
  else if (unknown.length > 0) parts.push(`No se sabe el stock de ${parts.length > 0 ? shortShops(named(unknown)) : shopsObject(named(unknown))}.`);
  if (restarted.length > 0) {
    const stock = parts.length > 0 ? shortShops(named(restarted)) : shopsObject(named(restarted));
    parts.push(`El stock de ${stock} se cuenta desde ${view.openDay ? "hoy" : "ese día"}.`);
  }
  if (view.openDay) parts.push(`Datos hasta las ${asOf}.`);

  const tone = differs || unchecked.length > 0 || unknown.length > 0 ? "warn" : balanced.length > 0 ? "ok" : "none";
  return { tone, text: parts.join(" ") };
}

/** "Quedan 9 avisos por revisar." */
export function reviewSentence(count: number): string {
  return count === 1 ? "Queda 1 aviso por revisar." : `Quedan ${count} avisos por revisar.`;
}

const otherSum = (other: Record<string, number>) => Object.values(other).reduce((acc, n) => acc + n, 0);

/**
 * The day in kilos and in euros. Each line names the shops it adds up when they are not all;
 * transfers between the shops counted cancel out and are left out. A line nobody can work out
 * is not there. When the records do not add up, the difference is a term: the sum is always true.
 */
export function daySums(view: DayCloseView): Sum[] {
  const sums: Sum[] = [];
  const names = view.shops.map((s) => s.name);
  const counted = names.filter((_, i) => !view.kilos.leftOut.includes(i));
  const kilos = view.kilos.total;
  const partial = counted.length < names.length;

  if (kilos !== null) {
    const quantity = (grams: number | null) => figure(grams, kg);
    const terms: SumTerm[] = [
      { label: partial ? `Había en ${totalOf(counted, names.length)}` : "Había al abrir", sign: "", value: quantity(kilos.opening) },
      { label: "Entró", sign: "+", value: quantity(kilos.received) },
    ];
    const transfers = kilos.transferIn - kilos.transferOut;
    if (transfers !== 0) terms.push(signedTerm("Traspasos", transfers, kg));
    const other = otherSum(kilos.other);
    if (other !== 0) terms.push(signedTerm("Otros", other, kg));
    terms.push({ label: "Vendido", sign: "−", value: quantity(kilos.sold) }, { label: "Merma", sign: "−", value: quantity(kilos.waste) });
    if (kilos.difference !== 0) terms.push(signedTerm("No coincide", kilos.difference, kg));
    sums.push({ terms, result: { label: "Queda", value: kg(kilos.closing ?? 0), unit: "kg" } });
  }

  const withMoney = view.shops.filter((s) => s.state !== "missing");
  const { cashCents, cardCents, bizumCents, revenueCents } = view.summary.total;
  if (withMoney.length > 0 && revenueCents + cashCents + cardCents + bizumCents !== 0) {
    const covered = named(withMoney);
    const same = kilos !== null && covered.join() === counted.join();
    const euros = (cents: number) => figure(cents, eur);
    const terms: SumTerm[] = [
      { label: same || (kilos === null && covered.length === names.length) ? "Efectivo" : `Efectivo en ${shortTotal(covered, names.length)}`, sign: "", value: euros(cashCents) },
      { label: "Tarjeta", sign: "+", value: euros(cardCents) },
      { label: "Bizum", sign: "+", value: euros(bizumCents) },
    ];
    const unpaid = revenueCents - cashCents - cardCents - bizumCents;
    if (unpaid !== 0) terms.push(signedTerm("No coincide", unpaid, eur));
    sums.push({ terms, result: { label: "Ventas", value: eur(revenueCents), unit: "€" } });
  }
  return sums;
}

/** "las 3", "1 y 2", "Delicias". A shop may be called "Las Fuentes": only the head that counts them all is lowered. */
function shortTotal(names: readonly string[], all: number): string {
  return names.length === all && all > 1 ? `las ${all}` : totalOf(names, all);
}

/** Phones have no column for the shops together: their tickets and margin in a sentence. */
export function togetherSentence(view: DayCloseView): string | null {
  const selling = view.shops.filter((s) => s.state === "detail");
  const { tickets, marginCents, marginPercent } = view.summary.total;
  if (selling.length < 2) return null;
  const margin = marginPercent === null ? "margen sin datos" : `${eur(marginCents)} € de margen, el ${formatPercentWhole(marginPercent)}`;
  return `${totalOf(named(selling), view.shops.length)}: ${formatCount(tickets, TICKET_WORDS)} y ${margin}.`;
}

/** What was compared, what was not, and what the figures leave out. One fact per sentence. */
export function smallPrint(view: DayCloseView): string[] {
  const out: string[] = [];
  if (view.checks.rowsChecked > 0) {
    out.push("Comprobado con tickets, descargas publicadas y traspasos aprobados.");
    out.push(view.otherKinds.length > 0 ? "La merma y los otros movimientos no tienen otro registro y no se ha contado el género." : "La merma no tiene otro registro y no se ha contado el género.");
  }
  const partDay = view.shops.filter((s) => s.partDay && s.state === "detail");
  if (partDay.length > 0) out.push(`La caja de ${shortShops(named(partDay))} estuvo apagada parte del día: faltan ventas.`);
  const { lateSales, summary } = view;
  if (lateSales.tickets > 0) {
    const shops = lateSales.shopIndexes.map((i) => view.shops[i]);
    const one = lateSales.tickets === 1;
    out.push(
      `Incluye ${formatCount(lateSales.tickets, TICKET_WORDS)} de ${shopsObject(named(shops))} (${eur(lateSales.totalCents)} €) que ${one ? "llegó" : "llegaron"} después de las ${REPORT_TIME}: el mensaje de cierre no ${one ? "lo" : "los"} incluía.`,
    );
    if (lateSales.laterDayTickets > 0) out.push(`${formatCount(lateSales.laterDayTickets, { one: "llegó", other: "llegaron" })} ya otro día, de una venta sin conexión.`);
  }
  if (summary.total.linesWithoutCost > 0) {
    out.push(`El margen no cuenta ${formatCount(summary.total.linesWithoutCost, { one: "línea sin coste", other: "líneas sin coste" })}.`);
  }
  if (view.products.some((p) => p.stock.some((s) => !s.opening || !s.closing)) || view.shops.some((s) => !s.salesKnown)) {
    out.push("«s/d» es sin datos: el stock solo se da cuando hay ventas de todos los días desde que llegó el género.");
  }
  return out;
}
