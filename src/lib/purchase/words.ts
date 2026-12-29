import { crates, kg, NOTHING, UNKNOWN } from "@/lib/admin/figures";
import { shopsObject, theShops } from "@/lib/admin/shop-words";
import { signedTerm, type Sum, type SumTerm } from "@/lib/admin/sum";
import { closureReason, eventLabel } from "@/lib/calendar-names";
import { CLOSING_DAYS_HREF, closingDaysUnset, WEEKLY_CLOSURE_NAME } from "@/lib/closing-days";
import { forecastGapNotes, NO_GAPS } from "@/lib/forecast/messages";
import { CRATE_WORDS, formatCount, formatInt, pluralWord, UNIT_WORDS } from "@/lib/money";
import { formatTimeMadrid, formatLongDayEs, madridToday, daysBetween, addDays, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
import { onDay } from "./reasons";
import { REPORT_TIME, type PurchaseRow, type PurchaseView } from "./types";

/** The buying screen in the shop's words: what it is for, what it rests on and the order as a sum. */

const list = new Intl.ListFormat("es-ES", { type: "conjunction" });
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const weekdayName = (day: string) => WEEKDAY_NAMES_ES[weekdayOf(day)];
/** "sábado 2" */
export const shortDate = (day: string) => `${weekdayName(day)} ${Number(day.slice(8, 10))}`;

export function purchaseTitle(day: string, today: string): string {
  const days = daysBetween(today, day);
  return days === 0 ? "Compra para hoy" : days === 1 ? "Compra para mañana" : `Compra para el ${shortDate(day)}`;
}

/** "Martes 29 de diciembre" */
export const dateLine = (day: string) => capital(formatLongDayEs(day));

/** When it was worked out and from what; the weekday and not "hoy", because a list is read the next morning. */
export function basisSentence(view: PurchaseView, { withDate = false }: { withDate?: boolean } = {}): string {
  if (view.gaps.nothingKnown) return `Es tu pedido habitual de un ${weekdayName(view.day)}.`;
  const on = madridToday(new Date(view.asOf));
  if (view.gaps.noSales) return `Calculado el ${withDate ? shortDate(on) : weekdayName(on)} a las ${formatTimeMadrid(view.asOf)} con lo contado.`;
  return `Calculado el ${withDate ? shortDate(on) : weekdayName(on)} a las ${formatTimeMadrid(view.asOf)} con las ventas de 7 días, hasta el ${weekdayName(view.week.to)}.`;
}

/** Whether the figures can still move; for later days, the warnings say why they will. Without sales per product, what the 04:30 message says. */
export function statusSentence(view: PurchaseView): string | null {
  if (view.gaps.nothingKnown) return forecastGapNotes("es", view.gaps, view.rows.length > 0).join(" ");
  const ahead = daysBetween(view.today, view.day);
  if (ahead === 0) return "Es el cálculo del mensaje de las 04:30, con el stock de ahora.";
  if (ahead > 1) return null;
  if (view.calendar.some((c) => c.date === view.today && c.closed)) return "Hoy está cerrado: la cifra es definitiva.";
  return view.stillSelling ? `Cuenta con lo que falta por vender hoy. La cifra definitiva, a partir de las ${REPORT_TIME}.` : "Hoy ya ha terminado: la cifra es definitiva.";
}

export interface PurchaseWarning {
  text: string;
  link?: { href: string; label: string };
}

/** What the figures cannot count on, each with what to do about it. `dayClose`: that screen, while it is on. */
export function purchaseWarnings(view: PurchaseView, dayClose: string | null = null): PurchaseWarning[] {
  const out: PurchaseWarning[] = [];
  // In the words of the 04:30 message, the stock last. When nothing is known the line under the title says it.
  const notes = view.gaps.nothingKnown ? [] : forecastGapNotes("es", view.gaps, true);
  const fix = view.stockFixable && dayClose !== null ? { href: dayClose, label: "Arreglarlo en el cierre" } : null;
  notes.forEach((text, i) => out.push(fix !== null && view.gaps.stockUnknown.length > 0 && i === notes.length - 1 ? { text, link: fix } : { text }));
  const next = view.countedDays.find((d) => d.date === addDays(view.day, 1));
  if (next?.closed != null && next.closed !== WEEKLY_CLOSURE_NAME) {
    out.push({
      text: `El ${shortDate(next.date)} se cierra y esta compra es solo para el ${shortDate(view.day)}: si no vas a poder comprar antes de volver a abrir, añade tú las cajas de esos días. El mensaje de las 04:30 tampoco las cuenta.`,
    });
  }
  const unsold = Math.max(0, daysBetween(view.today, view.day) - 1);
  if (unsold > 0) {
    out.push({ text: `${unsold === 1 ? "Falta 1 día" : `Faltan ${unsold} días`} por vender antes del ${weekdayName(view.day)}: las cifras salen bajas. Vuelve a mirarlo la víspera.` });
  }
  // A usual order says itself what a day off changes.
  if (closingDaysUnset(view.closingDays) && !view.gaps.nothingKnown) {
    out.push({
      text: "Di qué días cierra cada tienda: sin eso, la compra cuenta con que abren todos los días.",
      link: { href: CLOSING_DAYS_HREF, label: "Elegir los días" },
    });
  }
  return out;
}

/** "24 cajas y 3 de envasados": cases of packaged goods are never added to crates. */
export function casesPhrase(crates: number, packaged: number): string {
  if (packaged === 0) return formatCount(crates, CRATE_WORDS);
  return crates === 0 ? `${formatCount(packaged, CRATE_WORDS)} de envasados` : `${formatCount(crates, CRATE_WORDS)} y ${formatInt(packaged)} de envasados`;
}

/** The order as a sum: a normal day, what this one adds or takes away, and what has no usual order. Always true. */
export function orderSum(all: readonly PurchaseRow[], day: string): Sum {
  const rows = all.filter((r) => r.unit === "g");
  const packaged = all.filter((r) => r.unit === "unit").reduce((acc, r) => acc + r.crates, 0);
  const add = (pick: (r: PurchaseRow) => number) => rows.reduce((acc, r) => acc + pick(r), 0);
  const usual = add((r) => r.usualCrates ?? 0);
  const change = add((r) => (r.usualCrates === null ? 0 : r.crates - r.usualCrates));
  const without = add((r) => (r.usualCrates === null ? r.crates : 0));
  const terms: SumTerm[] = [{ label: `Un ${weekdayName(day)} normal`, sign: "", value: formatInt(usual) }];
  if (change !== 0) terms.push(signedTerm(change > 0 ? "De más" : "De menos", change, formatInt));
  if (without > 0) terms.push({ label: "Sin pedido habitual", sign: "+", value: formatInt(without) });
  const total = add((r) => r.crates);
  const unit = packaged === 0 ? pluralWord(total, CRATE_WORDS) : `${pluralWord(total, CRATE_WORDS)} y ${formatInt(packaged)} de envasados`;
  return { terms, result: { label: "Comprar para un día", value: formatInt(total), unit } };
}

/** The same sum as a sentence, for paper: "82 cajas: 64 de un martes normal, 16 de más y 2 sin pedido habitual." */
export function orderSentence(rows: readonly PurchaseRow[], day: string): { total: string; parts: string } {
  const { terms, result } = orderSum(rows, day);
  const parts = terms.map((t, i) => (i === 0 ? `${t.value} de ${t.label.toLowerCase()}` : `${t.value} ${t.label.toLowerCase()}`));
  return { total: `${result.value} ${result.unit}`, parts: list.format(parts) };
}

/** "Nochevieja el jueves 31; cerrado el viernes 1 (Año Nuevo)." null when nothing special counts. */
export function countedSentence(view: PurchaseView): string | null {
  const parts = view.countedDays.flatMap((d) =>
    d.closed !== null ? [`cerrado el ${shortDate(d.date)} (${capital(closureReason(d.closed))})`] : d.events.map((e) => `${e.name} el ${shortDate(d.date)}`),
  );
  return parts.length === 0 ? null : `${capital(parts.join("; "))}.`;
}

/**
 * What of those days the calculation puts into this order: its own weekday and, days ahead, the
 * strongest fiesta. "Ya cuentan el −15 % del martes y Nochevieja." Another day's weekday never counts.
 */
export function countedCaption(view: PurchaseView): string {
  if (view.gaps.nothingKnown) return "Tu pedido habitual no cuenta ninguna fiesta.";
  const own = view.countedDays.find((d) => d.date === view.day)?.weekdayEffect ?? null;
  const fiestas = [...new Set(view.countedDays.flatMap((d) => d.events.filter((e) => e.effects.length > 0).map((e) => e.name)))];
  const counts = [...(own === null ? [] : [`el ${own} del ${weekdayName(view.day)}`]), ...(fiestas.length > 1 ? ["la fiesta más fuerte"] : fiestas)];
  if (counts.length === 0) return "Ninguna fiesta cambia esta compra.";
  return `Ya ${counts.length === 1 ? "cuenta" : "cuentan"} ${list.format(counts)}.`;
}

/** The list of what to buy is empty: the shops have enough. */
export const NOTHING_TO_BUY = "Ese día no hace falta comprar nada.";

/** What the figures do and do not cover. */
export function coverSentences(view: PurchaseView): string[] {
  const out = [`La compra es para vender el ${weekdayName(view.day)}, un solo día. Si no vas a comprar los días siguientes, añade tú sus cajas.`];
  if (view.closedThatDay.length > 0) out.push(`${theShops(view.closedThatDay)} no ${view.closedThatDay.length === 1 ? "abre" : "abren"} ese día: ni sus ventas ni su stock cuentan.`);
  for (const m of view.missingSales) out.push(`Faltan ventas de ${shopsObject([m.shop])} en ${m.days} de sus ${m.of} días: su media sale de los otros.`);
  out.push("No cuenta la merma que habrá ni lo pedido que aún no esté descargado y publicado. Es una recomendación: Huerta no hace ningún pedido.");
  if (view.skipped > 0) out.push(`${formatCount(view.skipped, { one: "producto sin ventas apuntadas en 7 días ni pedido habitual no aparece", other: "productos sin ventas apuntadas en 7 días ni pedido habitual no aparecen" })}.`);
  return out;
}

/** Neither sales nor a usual order: there is nothing to show. */
export const NOTHING_TO_GO_BY = forecastGapNotes("es", { ...NO_GAPS, nothingKnown: true }, false)[0];

export interface ProductTerm {
  sign: "" | "÷" | "×" | "+" | "−" | "=";
  label: string;
  note?: string;
  value: string;
  /** A result: a line above it, and bold. */
  result?: boolean;
}

const factor = (n: number) => n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** An estimate, said as one: "unos 33 kg"; under ten kilos with one decimal. */
export function roughly(grams: number): string {
  if (grams < 50) return "casi nada";
  const kilos = grams / 1000;
  return `unos ${kilos.toLocaleString("es-ES", { maximumFractionDigits: kilos < 10 ? 1 : 0 })} kg`;
}

/** What is taken off for the stock, and of which shops: what nobody can know is not. */
function stockTerms(row: PurchaseRow, view: PurchaseView): ProductTerm[] {
  const counted = view.shops.flatMap((s, i) => (view.counted.includes(s.name) ? [{ name: s.name, known: row.stockByShop[i] !== null }] : []));
  const known = counted.filter((s) => s.known).map((s) => s.name);
  const unknown = counted.filter((s) => !s.known).map((s) => s.name);
  // What a shop worked out by its counts has left, each with when it was counted.
  const byCounts = (row.estimate?.stock ?? []).filter((s) => row.estimate?.counts.some((c) => c.shopId === s.shopId));
  const countTerms: ProductTerm[] = byCounts.map((s) => ({
    sign: "−",
    label: `Queda en ${shopsObject([s.shop])}`,
    note: `contado el ${weekdayName(madridToday(new Date(s.countedAt)))} a las ${formatTimeMadrid(s.countedAt)}${s.lessExpected ? ", menos lo que se esperaba desde entonces" : ""}`,
    value: `${kg(s.grams)} kg`,
  }));
  if (known.length === 0) return countTerms.length > 0 ? countTerms : [{ sign: "−", label: "Stock", note: "no se sabe: no se resta", value: UNKNOWN }];
  const terms: ProductTerm[] = [
    {
      sign: "−",
      label: known.length === view.shops.length ? `Queda en las ${known.length} tiendas` : `Queda en ${shopsObject(known)}`,
      note: unknown.length === 0 ? undefined : `lo de ${shopsObject(unknown)} no se sabe: no se resta`,
      value: `${kg(row.stock - byCounts.reduce((acc, s) => acc + s.grams, 0))} kg`,
    },
  ];
  if (row.stillToSell > 0) terms.push({ sign: "+", label: "Se venderá hoy todavía", note: "lo que se espera menos lo ya vendido", value: roughly(row.stillToSell) });
  return [...terms, ...countTerms];
}

/** How one product's crates come out, step by step, as the advice works them out (adviceFor). */
export function productTerms(row: PurchaseRow, view: PurchaseView): ProductTerm[] {
  // Packaged goods have no sum of sales: their lines say why, shop by shop.
  if (row.unit === "unit") return [];
  const usualDay = `Un ${weekdayName(view.day)} normal`;
  if (view.gaps.nothingKnown) return [{ sign: "", label: usualDay, note: "tu pedido habitual, tal cual", value: formatCount(row.crates, CRATE_WORDS), result: true }];
  const days = formatCount(row.openDays, { one: "día", other: "días" });
  const closures = view.closedLately.map((c) => `el ${Number(c.date.slice(8, 10))} fue ${eventLabel(c.name)}`);
  const openNote = closures.length === 0 ? undefined : `${formatCount(row.openDays, { one: "día abierto", other: "días abiertos" })}: ${list.format(closures)}`;
  const soldNote = [
    ...(view.counted.length < view.shops.length ? [`en ${shopsObject(view.counted)}`] : []),
    // Half a day is no day of sales: today comes in when it is over.
    `hasta el ${weekdayName(view.week.to)}`,
    ...(view.adjusted ? ["ajustado a los días de cada tienda"] : openNote === undefined ? [] : [openNote]),
  ].join(", ");
  const worked = row.needed - row.usualPart;
  const missing = (grams: number) => (grams === 0 ? "nada" : roughly(grams));
  const counts = row.estimate?.counts ?? [];
  const sales: ProductTerm[] = view.counted.length === 0 ? [] : [
    { sign: "", label: "Vendido en 7 días", note: soldNote, value: `${kg(row.sold)} kg` },
    { sign: "÷", label: days, value: `${kg(row.average)} kg` },
  ];
  // Each shop's counts give its own use a day, added to what the others sell.
  const perDay = (c: (typeof counts)[number]) => Math.round(c.grams / c.days);
  const daily: ProductTerm[] = counts.map((c, i) => ({
    sign: i === 0 && sales.length === 0 ? "" : "+",
    label: `Sale en ${shopsObject([c.shop])}`,
    note: `según lo contado en ${formatCount(c.days, { one: "día", other: "días" })}`,
    value: `${kg(perDay(c))} kg`,
  }));
  const together: ProductTerm[] = counts.length === 0 || (sales.length === 0 && counts.length === 1) ? [] : [{ sign: "=", label: "Sale al día", value: `${kg((sales.length === 0 ? 0 : row.average) + counts.reduce((acc, c) => acc + perDay(c), 0))} kg`, result: true }];
  return [
    ...sales,
    ...daily,
    ...together,
    ...(row.weekdayFactor === 1 ? [] : [{ sign: "×", label: capital(weekdayName(view.day)), value: factor(row.weekdayFactor) } as const]),
    ...(row.fiestaName === null
      ? []
      : [{ sign: "×", label: eventLabel(row.fiestaName), note: row.fiestaDate === null ? undefined : onDay(row.fiestaDate, view.today), value: factor(row.fiestaMultiplier) } as const]),
    { sign: "=", label: "Se espera vender", value: roughly(row.expected), result: true },
    { sign: "×", label: `Un ${Math.round((row.safetyBuffer - 1) * 100)} % más`, note: "para que no falte", value: roughly(row.buffered) },
    ...stockTerms(row, view),
    // Each of these shops needs at least nothing, so what the others have over does not lower the usual part.
    ...(row.usualPart === 0
      ? []
      : ([
          { sign: "=", label: `Falta en ${shopsObject([...view.counted, ...counts.map((c) => c.shop)])}`, value: missing(worked), result: true },
          { sign: "+", label: `Lo de siempre en ${shopsObject(row.estimate?.usualShops ?? view.gaps.onUsual)}`, note: `su parte de ${usualDay.toLowerCase()}`, value: roughly(row.usualPart) },
        ] as const)),
    { sign: "=", label: "Falta", value: missing(row.needed), result: true },
    { sign: "÷", label: `${(row.crateSize / 1000).toLocaleString("es-ES", { maximumFractionDigits: 3 })} kg por caja`, note: "se redondea hacia arriba", value: formatCount(row.crates, CRATE_WORDS) },
  ];
}

/** Head of the stock column: how many shops it adds up when some give no data (the warning names them). */
export function stockHead(view: PurchaseView): string {
  const known = view.shops.length - view.stockUnknownIn.length;
  return known === 0 || known === view.shops.length ? "En tiendas, cajas" : `En ${known} de ${view.shops.length} tiendas, cajas`;
}

/** Stock in crates: "2,1", "–" when nothing is left, "s/d" when no shop's stock is known. */
export function stockText(row: PurchaseRow): string {
  if (row.stockShown === "unknown") return UNKNOWN;
  const stock = row.knownStock / row.crateSize;
  return stock < 0.05 ? NOTHING : crates(stock);
}

export const stockOfShop = (amount: number | null, unit: PurchaseRow["unit"] = "g") => (amount === null ? UNKNOWN : unit === "unit" ? formatCount(amount, UNIT_WORDS) : `${kg(amount)} kg`);
