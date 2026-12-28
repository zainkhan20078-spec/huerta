import { crates, kg, NOTHING, UNKNOWN } from "@/lib/admin/figures";
import { shopsObject, theShops } from "@/lib/admin/shop-words";
import { signedTerm, type Sum, type SumTerm } from "@/lib/admin/sum";
import { closureReason, eventLabel } from "@/lib/calendar-names";
import { CLOSING_DAYS_HREF, closingDaysUnset, WEEKLY_CLOSURE_NAME } from "@/lib/closing-days";
import { CRATE_WORDS, formatCount, formatInt, pluralWord } from "@/lib/money";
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
  const on = madridToday(new Date(view.asOf));
  return `Calculado el ${withDate ? shortDate(on) : weekdayName(on)} a las ${formatTimeMadrid(view.asOf)} con las ventas de los últimos 7 días.`;
}

/** Whether the figures can still move; for later days, the warnings say why they will. */
export function statusSentence(view: PurchaseView): string | null {
  const ahead = daysBetween(view.today, view.day);
  if (ahead === 0) return "Es el cálculo del mensaje de las 04:30, con las ventas y el stock de ahora.";
  if (ahead > 1) return null;
  if (view.calendar.some((c) => c.date === view.today && c.closed)) return "Hoy está cerrado: la cifra es definitiva.";
  return view.stillSelling ? `Cuenta con lo que falta por vender hoy. La cifra definitiva, a partir de las ${REPORT_TIME}.` : "Hoy ya ha terminado: la cifra es definitiva.";
}

export interface PurchaseWarning {
  text: string;
  link?: { href: string; label: string };
}

/** What makes the figures come out low, each with what to do about it. */
export function purchaseWarnings(view: PurchaseView): PurchaseWarning[] {
  const out: PurchaseWarning[] = [];
  // Shops with the same gap are said together.
  const gaps = new Map<string, string[]>();
  for (const m of view.missingSales) {
    const stock = view.stockUnknownIn.includes(m.shop) ? ", y tampoco se sabe su stock" : "";
    const rest = `en ${m.days} de ${m.of} días${stock}: cuentan como días sin vender y las cifras salen bajas.`;
    gaps.set(rest, [...(gaps.get(rest) ?? []), m.shop]);
  }
  for (const [rest, names] of gaps) out.push({ text: `Faltan las ventas por producto de ${shopsObject(names)} ${rest}` });
  const stockless = view.stockUnknownIn.filter((shop) => view.missingSales.every((m) => m.shop !== shop));
  if (stockless.length > 0) out.push({ text: `No se sabe el stock de ${shopsObject(stockless)}: se resta lo registrado y la compra puede salir corta.` });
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
  if (closingDaysUnset(view.closingDays)) {
    out.push({
      text: "Di qué días cierra cada tienda: sin eso, un día de descanso cuenta como abierto y la compra sale corta.",
      link: { href: CLOSING_DAYS_HREF, label: "Elegir los días" },
    });
  }
  return out;
}

/** The order as a sum: a normal day, what this one adds or takes away, and what has no usual order. Always true. */
export function orderSum(rows: readonly PurchaseRow[], day: string): Sum {
  const add = (pick: (r: PurchaseRow) => number) => rows.reduce((acc, r) => acc + pick(r), 0);
  const usual = add((r) => r.usualCrates ?? 0);
  const change = add((r) => (r.usualCrates === null ? 0 : r.crates - r.usualCrates));
  const without = add((r) => (r.usualCrates === null ? r.crates : 0));
  const terms: SumTerm[] = [{ label: `Un ${weekdayName(day)} normal`, sign: "", value: formatInt(usual) }];
  if (change !== 0) terms.push(signedTerm(change > 0 ? "De más" : "De menos", change, formatInt));
  if (without > 0) terms.push({ label: "Sin pedido habitual", sign: "+", value: formatInt(without) });
  const total = add((r) => r.crates);
  return { terms, result: { label: "Comprar para un día", value: formatInt(total), unit: pluralWord(total, CRATE_WORDS) } };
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
  out.push("No cuenta la merma que habrá ni lo pedido que aún no esté descargado y publicado. Es una recomendación: Huerta no hace ningún pedido.");
  if (view.skipped > 0) out.push(`${formatCount(view.skipped, { one: "producto sin ventas en 7 días ni pedido habitual no aparece", other: "productos sin ventas en 7 días ni pedido habitual no aparecen" })}.`);
  return out;
}

/** Nobody sold anything in the 7 days: there is nothing to work a figure out from. */
export function hasNoSales(view: PurchaseView): boolean {
  return view.closed === null && view.rows.every((r) => r.sold === 0);
}

/** Without sales, the order is the usual one. */
export function asUsual(rows: readonly PurchaseRow[]): PurchaseRow[] {
  return rows.filter((r) => (r.usualCrates ?? 0) > 0).map((r) => ({ ...r, crates: r.usualCrates ?? 0, deltaCrates: 0, bigChange: false, reason: "–", magnitude: 0 }));
}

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

/** How one product's crates come out, step by step, as computeForecast works them out. */
export function productTerms(row: PurchaseRow, view: PurchaseView): ProductTerm[] {
  const days = formatCount(row.openDays, { one: "día", other: "días" });
  const closures = view.closedLately.map((c) => `el ${Number(c.date.slice(8, 10))} fue ${eventLabel(c.name)}`);
  const openNote = closures.length === 0 ? undefined : `${formatCount(row.openDays, { one: "día abierto", other: "días abiertos" })}: ${list.format(closures)}`;
  const stockLabel = row.stockShown !== "full" ? "Stock registrado" : view.closedThatDay.length > 0 ? "Queda en las tiendas que abren" : `Queda en las ${view.shops.length} tiendas`;
  return [
    { sign: "", label: "Vendido en 7 días", note: view.adjusted ? "ajustado a los días que abre cada tienda" : openNote, value: `${kg(row.sold)} kg` },
    { sign: "÷", label: days, value: `${kg(row.average)} kg` },
    ...(row.weekdayFactor === 1 ? [] : [{ sign: "×", label: capital(weekdayName(view.day)), value: factor(row.weekdayFactor) } as const]),
    ...(row.fiestaName === null
      ? []
      : [{ sign: "×", label: eventLabel(row.fiestaName), note: row.fiestaDate === null ? undefined : onDay(row.fiestaDate, view.today), value: factor(row.fiestaMultiplier) } as const]),
    { sign: "=", label: "Se espera vender", value: roughly(row.expected), result: true },
    { sign: "×", label: `Un ${Math.round((row.safetyBuffer - 1) * 100)} % más`, note: "para que no falte", value: roughly(row.buffered) },
    { sign: "−", label: stockLabel, note: row.stockShown === "full" ? undefined : "puede no ser el real", value: `${kg(row.stock)} kg` },
    ...(row.stillToSell === 0
      ? []
      : [
          {
            sign: "+",
            label: "Se venderá hoy todavía",
            note:
              view.stockUnknownIn.length > 0
                ? `sin contar ${shopsObject(view.stockUnknownIn)}: no se sabe lo que vende`
                : `${view.closedThatDay.length > 0 ? "en esas tiendas, " : ""}lo que se espera menos lo ya vendido`,
            value: roughly(row.stillToSell),
          } as const,
        ]),
    { sign: "=", label: "Falta", value: row.needed === 0 ? "nada" : roughly(row.needed), result: true },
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

export const stockOfShop = (grams: number | null) => (grams === null ? UNKNOWN : `${kg(grams)} kg`);
