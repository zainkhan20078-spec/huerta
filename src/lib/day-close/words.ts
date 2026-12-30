import { eur, figure, int, kg, UNKNOWN } from "@/lib/admin/figures";
import { shopsObject, shortShops, theOthers, theShops, totalOf } from "@/lib/admin/shop-words";
import { signedTerm, type Sum, type SumTerm } from "@/lib/admin/sum";
import { closureReason } from "@/lib/calendar-names";
import { NOT_OPENED_NAME } from "@/lib/closing-days";
import { formatCount, formatPercentWhole } from "@/lib/money";
import { bookedLater, totalAtClosing } from "@/lib/shop-day";
import { REPORT_TIME, type DayCloseProduct, type DayCloseShop, type DayCloseView, type Source } from "./types";
import { allProducts } from "./view";

/**
 * What the day close concludes, in the shop's words: the sentence under the title, the day as
 * two sums and the small print. It only speaks for the records: nobody counted the produce, and
 * money has no second record, so nothing here says "al céntimo".
 */

const TICKET_WORDS = { one: "ticket", other: "tickets" } as const;

const named = (shops: readonly DayCloseShop[]) => shops.map((s) => s.name);

/** A shop on its scale that day: nothing of it can be checked product by product, and that is no fault. */
export const onScale = (s: DayCloseShop): boolean => s.record.sells_on === "scale" && (s.state === "total" || s.state === "missing");

/** A day that is over on which a scale shop's total was to be typed, and was not. */
export function totalForgotten(s: DayCloseShop, openDay: boolean): boolean {
  const { record } = s;
  if (openDay || !s.typesTotals || !onScale(s) || bookedLater(record) || record.revenue !== null) return false;
  return record.first_record !== null && record.day >= record.first_record;
}

/** Every open shop sells on its scale: the headline has the money, or why there is none. */
function scaleVerdict(view: DayCloseView, asOf: string): Verdict {
  const { shops } = view;
  const open = shops.filter((s) => s.state !== "closed");
  const given = open.filter((s) => s.record.revenue !== null);
  const rest = open.filter((s) => !given.includes(s));
  const all = (list: readonly DayCloseShop[]) => list.length === shops.length && list.length > 1;
  const who = (list: readonly DayCloseShop[]) => (all(list) ? `Las ${list.length} tiendas` : theShops(named(list)));
  const parts: string[] = [];
  if (given.length > 0) {
    const cents = given.reduce((acc, s) => acc + view.summary.shops[shops.indexOf(s)].revenueCents, 0);
    parts.push(`${all(given) ? `Las ${given.length}` : theShops(named(given))} ${given.length === 1 ? "ha" : "han"} cerrado: ${eur(cents)} €.`);
  }
  const waiting = rest.filter((s) => totalAtClosing(s.record, s.typesTotals));
  const untyped = rest.filter((s) => s.record.today && !s.typesTotals);
  const without = rest.filter((s) => !waiting.includes(s) && !untyped.includes(s));
  if (waiting.length > 0) parts.push(`${who(waiting)} ${waiting.length === 1 ? "vende" : "venden"} en la balanza: su total se apunta al cerrar.`);
  if (untyped.length > 0) parts.push(`${who(untyped)} ${untyped.length === 1 ? "vende" : "venden"} en la balanza: no hay datos de sus ventas.`);
  if (without.length > 0) parts.push(`De ${all(without) ? `las ${without.length}` : shortShops(named(without))} no hay datos de ventas.`);
  const closed = shops.filter((s) => s.state === "closed");
  if (closed.length > 0) parts.push(...closedParts(closed));
  if (view.openDay) parts.push(`Datos hasta las ${asOf}.`);
  return { tone: open.some((s) => totalForgotten(s, view.openDay)) ? "warn" : "none", text: parts.join(" ") };
}

export interface Verdict {
  /** "ok" gets the check, "warn" the triangle, "none" neither (nothing was there to check). */
  tone: "ok" | "warn" | "none";
  text: string;
}

/** Every shop closed and nothing moved: there is nothing to add up. */
export function isQuietClosedDay(view: DayCloseView): boolean {
  return (
    view.shops.every((s) => s.state === "closed") &&
    allProducts(view).every((p) => p.shops.every((f) => f.received === 0 && f.transferIn === 0 && f.transferOut === 0 && f.sold === 0 && f.waste === 0 && Object.keys(f.other).length === 0))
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
  for (const product of allProducts(view).filter((p) => p.unit === "g")) {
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

/** "Limón −1,350 kg en la 2 y Cola −3 uds en la 1", the lowest first; three of them, and how many more. */
function belowZero(view: DayCloseView, missing: ReadonlyArray<{ p: DayCloseProduct; i: number }>): string {
  const NAMED = 3;
  // Kilos and units have no common order: each kind has its own.
  const list = [...missing].sort((a, b) => a.p.unit.localeCompare(b.p.unit) || a.p.shops[a.i].closing - b.p.shops[b.i].closing);
  const named = list.slice(0, NAMED).map(({ p, i }) => `${p.name} ${p.unit === "unit" ? `${int(p.shops[i].closing)} uds` : `${kg(p.shops[i].closing)} kg`} en ${shortShops([view.shops[i].name])}`);
  const rest = list.length - named.length;
  return new Intl.ListFormat("es", { type: "conjunction" }).format([...named, ...(rest > 0 ? [`${rest} más`] : [])]);
}

/** Does the day add up? `asOf`: the time of the figures, said while the day is still open. */
export function dayVerdict(view: DayCloseView, asOf: string): Verdict {
  const { shops } = view;
  if (isQuietClosedDay(view)) return { tone: "none", text: `${closedSentence(shops)} No hay nada que cuadrar.` };

  const open = shops.filter((s) => s.state !== "closed");
  const differs0 = differenceSentences(view).length > 0;
  if (!differs0 && open.length > 0 && open.every(onScale)) return scaleVerdict(view, asOf);

  const scale = shops.filter(onScale);
  const waiting = shops.filter((s) => s.state === "not_yet" && s.verdict !== "unbalanced");
  // What a shop on its scale sold is in its row and in the sum: it is not something that could not be checked.
  const unchecked = shops.filter((s) => s.verdict === "unchecked" && !onScale(s));
  // Records that add up say nothing about stock nobody knows: those shops are named apart.
  // A shop on its scale has no stock to be known: that is how it sells, not something to report.
  const hidden = shops.filter((s, i) => s.verdict !== "unchecked" && s.record.sells_on !== "scale" && view.kilos.shops[i].unknownStock > 0);
  const restarted = hidden.filter((s) => s.restarted);
  const unknown = hidden.filter((s) => !s.restarted);
  // Once the products of its scale are typed in, such a shop has kilos in the table and still no stock: "cuadra" is not
  // said of it. It is how it sells, so that alone is no warning. Of its money, the drawer can say that it fits.
  const typed = shops.filter((s, i) => s.verdict !== "unchecked" && s.record.sells_on === "scale" && s.state === "detail" && view.kilos.shops[i].unknownStock > 0);
  const balanced = shops.filter((s) => s.verdict === "balanced" && s.state !== "closed" && s.state !== "not_yet" && !hidden.includes(s) && !typed.includes(s));
  const closed = shops.filter((s) => s.state === "closed");
  const parts = differenceSentences(view);
  const differs = parts.length > 0;

  // Less than nothing on the shelf cannot be: the sums hold, and an entry is missing. That is not "cuadra".
  // Only where the stock is known: elsewhere the record is no stock, and the table says "s/d".
  const missing = allProducts(view).flatMap((p) => p.negative.map((i) => ({ p, i })));
  const below = balanced.filter((s) => missing.some((m) => m.i === shops.indexOf(s)));
  const sound = balanced.filter((s) => !below.includes(s));
  if (sound.length > 0) {
    // The short form stands for every shop: not while one's stock is unknown.
    const everyOpenShop = sound.length === shops.length - closed.length && !differs && hidden.length === 0 && typed.length === 0;
    const verb = sound.length === 1 ? "cuadra" : "cuadran";
    // Beside a shop that sells on its scale: "los kilos", which its money is not.
    const some = scale.length > 0 || typed.length > 0 ? `Los kilos cuadran al gramo en ${shopsObject(named(sound))}` : `${theShops(named(sound))} ${verb} al gramo`;
    parts.push(everyOpenShop ? "Cuadra al gramo, según lo registrado." : `${some}, según lo registrado.`);
  }
  if (below.length > 0) {
    const all = below.length === shops.length - closed.length;
    parts.push(`${all ? "Las cuentas salen" : `En ${parts.length > 0 ? shortShops(named(below)) : shopsObject(named(below))} las cuentas salen`}, pero falta alguna entrada: hay productos por debajo de cero: ${belowZero(view, missing.filter((m) => below.includes(shops[m.i])))}.`);
  }
  if (unchecked.length === shops.length) parts.push("No se puede comprobar: ninguna tienda tiene ventas por producto ese día.");
  else if (unchecked.length > 0) parts.push(`${theOthers(named(unchecked))} no se ${unchecked.length === 1 ? "puede" : "pueden"} comprobar.`);

  if (waiting.length === shops.length) parts.push("Todavía no hay ventas hoy.");
  else if (waiting.length > 0) parts.push(`${theOthers(named(waiting))} todavía no ${waiting.length === 1 ? "ha" : "han"} vendido nada.`);

  if (closed.length > 0) parts.push(...(closed.length === shops.length ? [closedSentence(closed)] : closedParts(closed)));
  const noStock = shops.filter((s) => unknown.includes(s) || typed.includes(s));
  if (noStock.length === shops.length) parts.push("No se sabe el stock de ninguna tienda.");
  else if (noStock.length > 0) parts.push(`No se sabe el stock de ${parts.length > 0 ? shortShops(named(noStock)) : shopsObject(named(noStock))}.`);
  const paid = typed.filter((s) => view.drawer?.[shops.indexOf(s)]?.status === "ok");
  if (paid.length > 0) parts.push(`El dinero de ${shortShops(named(paid))} cuadra.`);
  if (restarted.length > 0) {
    const stock = parts.length > 0 ? shortShops(named(restarted)) : shopsObject(named(restarted));
    parts.push(`El stock de ${stock} se cuenta desde ${view.openDay ? "hoy" : "ese día"}.`);
  }
  const forgotten = scale.filter((s) => totalForgotten(s, view.openDay));
  if (forgotten.length > 0) parts.push(`De ${shortShops(named(forgotten))} no hay datos de ventas.`);
  if (view.openDay) parts.push(`Datos hasta las ${asOf}.`);

  // Beside a shop on its scale, whose kilos nobody can check, the check waits until every shop that opened has
  // closed: the sentence says which shops the kilos stand for (DECISIONS 79).
  const allShut = open.every((s) => view.closings?.some((c) => c.shop_id === s.id && c.finished_at !== null));
  const tone = differs || unchecked.length > 0 || unknown.length > 0 || forgotten.length > 0 || below.length > 0 ? "warn" : balanced.length > 0 && (!open.some(onScale) || allShut) ? "ok" : "none";
  const text = parts.join(" ");
  return { tone, text: view.unitProducts ? text.replaceAll("al gramo", "al gramo y a la unidad") : text };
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
    const { count = 0, ...others } = kilos.other;
    const other = otherSum(others);
    if (other !== 0) terms.push(signedTerm("Otros", other, kg));
    terms.push({ label: "Vendido", sign: "−", value: quantity(kilos.sold) }, { label: "Merma", sign: "−", value: quantity(kilos.waste) });
    if (count !== 0) terms.push(signedTerm("Recuento", count, kg));
    if (kilos.difference !== 0) terms.push(signedTerm("No coincide", kilos.difference, kg));
    sums.push({ terms, result: { label: "Queda", value: kg(kilos.closing ?? 0), unit: "kg" } });
  }
  // Packaged goods have a sum of their own: units are never added to kilos.
  const units = view.units?.total;
  if (units) {
    const quantity = (n: number | null) => figure(n, int);
    const terms: SumTerm[] = [
      { label: partial ? `Envasados en ${totalOf(counted, names.length)}` : "Envasados al abrir", sign: "", value: quantity(units.opening) },
      { label: "Entró", sign: "+", value: quantity(units.received) },
    ];
    const moved = units.transferIn - units.transferOut;
    if (moved !== 0) terms.push(signedTerm("Traspasos", moved, int));
    terms.push({ label: "Vendido", sign: "−", value: quantity(units.sold) }, { label: "Merma", sign: "−", value: quantity(units.waste) });
    const { count = 0 } = units.other;
    if (count !== 0) terms.push(signedTerm("Recuento", count, int));
    if (units.difference !== 0) terms.push(signedTerm("No coincide", units.difference, int));
    sums.push({ terms, result: { label: "Queda", value: int(units.closing ?? 0), unit: "uds" } });
  }

  const { shops } = view.summary;
  const { cashCents, cardCents, bizumCents, revenueCents, scaleCents, paidCents } = view.summary.total;
  if (shops.some((s) => s.moneyKnown) && revenueCents + cashCents + cardCents + bizumCents !== 0) {
    const without = names.filter((_, i) => !shops[i].moneyKnown);
    const result = { label: without.length === 0 ? "Ventas" : `Ventas, sin ${shortShops(without)}`, value: eur(revenueCents), unit: "€" };
    const euros = (cents: number) => figure(cents, eur);
    // With no ticket in any shop there is nothing to split by how it was paid: the sum is by shop.
    if (paidCents === 0 && scaleCents !== 0) {
      sums.push({ terms: names.map((label, i) => ({ label, sign: i === 0 ? "" : "+", value: shops[i].moneyKnown ? euros(shops[i].revenueCents) : UNKNOWN })), result });
      return sums;
    }
    const covered = names.filter((_, i) => shops[i].splitKnown);
    // Beside the scale's term, "Efectivo" alone would read as every shop's.
    const same = kilos !== null && scaleCents === 0 && covered.join() === counted.join();
    const terms: SumTerm[] = [
      { label: same || (kilos === null && covered.length === names.length) ? "Efectivo" : `Efectivo en ${shortTotal(covered, names.length)}`, sign: "", value: euros(cashCents) },
      { label: "Tarjeta", sign: "+", value: euros(cardCents) },
      { label: "Bizum", sign: "+", value: euros(bizumCents) },
    ];
    if (scaleCents !== 0) terms.push(signedTerm(`Balanza de ${shortShops(names.filter((_, i) => shops[i].scaleCents !== 0))}`, scaleCents, eur));
    const unpaid = revenueCents - cashCents - cardCents - bizumCents - scaleCents;
    if (unpaid !== 0) terms.push(signedTerm("No coincide", unpaid, eur));
    sums.push({ terms, result });
  }
  return sums;
}

/** "las 3", "1 y 2", "Delicias". A shop may be called "Las Fuentes": only the head that counts them all is lowered. */
function shortTotal(names: readonly string[], all: number): string {
  return names.length === all && all > 1 ? `las ${all}` : totalOf(names, all);
}

/**
 * Phones have no column for the shops together: their tickets and margin in a sentence. A shop whose scale's products were typed
 * in has a margin and no number of tickets: then each of the two says its own shops.
 */
export function togetherSentence(view: DayCloseView): string | null {
  const selling = view.shops.filter((s) => s.state === "detail");
  const counting = selling.filter((s) => view.summary.shops[view.shops.indexOf(s)].ticketsKnown);
  const { tickets, marginCents, marginPercent } = view.summary.total;
  if (selling.length < 2) return null;
  const who = (shops: readonly DayCloseShop[]) => totalOf(named(shops), view.shops.length);
  const margin = marginPercent === null ? "margen sin datos" : `${eur(marginCents)} € de margen, el ${formatPercentWhole(marginPercent)}`;
  const count = formatCount(tickets, TICKET_WORDS);
  if (counting.length === selling.length) return `${who(selling)}: ${count} y ${margin}.`;
  return `${counting.length === 0 ? "" : `${who(counting)}: ${count}. `}${who(selling)}: ${margin}.`;
}

/** What was compared, what was not, and what the figures leave out. One fact per sentence. */
export function smallPrint(view: DayCloseView): string[] {
  const out: string[] = [];
  if (view.checks.rowsChecked > 0) {
    out.push("Comprobado con tickets, descargas publicadas y traspasos aprobados.");
    const others = view.otherKinds.filter((kind) => kind !== "count");
    const merma = others.length > 0 ? "La merma y los otros movimientos no tienen otro registro" : "La merma no tiene otro registro";
    // A count is only of the products it names: of the rest nobody has looked at the shelf.
    out.push(view.otherKinds.includes("count") ? `${merma}.` : `${merma} y no se ha contado el género.`);
  }
  const open = view.shops.filter((s) => s.state !== "closed");
  if (open.length > 0 && open.every(onScale)) out.push("Producto a producto no se sabe: venden en la balanza.");
  const partDay = view.shops.filter((s) => s.partDay && s.state === "detail");
  if (partDay.length > 0) out.push(`La caja de ${shortShops(named(partDay))} estuvo apagada parte del día: faltan ventas.`);
  const { lateSales, summary } = view;
  if (lateSales.tickets > 0 && view.reportTime !== null) {
    const shops = lateSales.shopIndexes.map((i) => view.shops[i]);
    const one = lateSales.tickets === 1;
    out.push(
      `Incluye ${formatCount(lateSales.tickets, TICKET_WORDS)} de ${shopsObject(named(shops))} (${eur(lateSales.totalCents)} €) que ${one ? "llegó" : "llegaron"} después de las ${view.reportTime ?? REPORT_TIME}: el mensaje de cierre no ${one ? "lo" : "los"} incluía.`,
    );
    if (lateSales.laterDayTickets > 0) out.push(`${formatCount(lateSales.laterDayTickets, { one: "llegó", other: "llegaron" })} ya otro día, de una venta sin conexión.`);
  }
  if (summary.total.linesWithoutCost > 0) {
    out.push(`El margen no cuenta ${formatCount(summary.total.linesWithoutCost, { one: "línea sin coste", other: "líneas sin coste" })}.`);
  }
  if (allProducts(view).some((p) => p.stock.some((s) => !s.opening || !s.closing)) || view.shops.some((s) => !s.salesKnown)) {
    out.push("«s/d» es sin datos: el stock solo se da cuando hay ventas de todos los días desde que llegó el género.");
  }
  return out;
}

/** The list with nothing in it claims only what was looked at. */
export function nothingToReview(view: DayCloseView): string {
  const open = view.shops.filter((s) => s.state !== "closed");
  const unchecked = open.filter((s) => !s.salesKnown);
  if (unchecked.length === 0) return "Nada por revisar: sin stock en negativo ni merma alta, y todo al precio de lista.";
  const checked = named(open.filter((s) => s.salesKnown));
  const rest = `${theOthers(named(unchecked))} no se ${unchecked.length === 1 ? "puede" : "pueden"} comprobar.`;
  return checked.length === 0 ? "Nada por revisar. No hay ventas por producto que comprobar." : `Nada por revisar en ${shopsObject(checked)}. ${rest}`;
}
