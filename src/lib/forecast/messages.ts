import { shopsObject } from "@/lib/admin/shop-words";
import { crateWord, fmtKg, plural } from "@/lib/bot/format";
import { NOT_OPENED_NAME } from "@/lib/closing-days";
import type { BotLocale } from "@/lib/env";
import { WEEKDAY_NAMES_EN, WEEKDAY_NAMES_ES } from "@/lib/time";

/**
 * Texts of the 04:30 buying advice (spec §S5.3), in Spanish (default) and English.
 * The English lines reproduce the spec wording EXACTLY:
 *   "Buy 50 crates of X instead of 70 — 14 crates still in stock + slow Tuesday"
 *   "Buy 95 crates of Uva Blanca — Nochevieja spike in 3 days"
 * Every function returns RAW text: formatForecastMessage escapes it for the channel.
 */

export type ForecastReason =
  | { kind: "stock"; crates: number }
  | { kind: "weekday"; weekday: number; trend: "slow" | "busy" }
  /** trend: "busy" when the event's multiplier is above 1.00, "slow" when below (demand-reducing event). */
  | { kind: "fiesta"; eventName: string; daysUntil: number; shopsClosed: boolean; trend: "slow" | "busy" }
  | { kind: "no_sales" }
  /** The stored crate weight is a mistake: the crates counted are 10 kg ones. */
  | { kind: "bad_crate"; grams: number };

export interface ForecastLineInput {
  productName: string;
  recommendedCrates: number;
  baselineCrates: number | null;
  reasons: readonly ForecastReason[];
}

function when(locale: BotLocale, daysUntil: number): string {
  if (daysUntil <= 0) return locale === "es" ? "hoy" : "today";
  if (daysUntil === 1) return locale === "es" ? "mañana" : "tomorrow";
  return locale === "es" ? `en ${daysUntil} días` : `in ${daysUntil} days`;
}

export function forecastReasonText(locale: BotLocale, r: ForecastReason): string {
  switch (r.kind) {
    case "stock":
      return locale === "es"
        ? `${plural(r.crates, "queda", "quedan")} ${r.crates} ${crateWord(r.crates, locale)} en stock`
        : `${r.crates} ${crateWord(r.crates, locale)} still in stock`;
    case "weekday": {
      if (locale === "es") return `${WEEKDAY_NAMES_ES[r.weekday]} ${r.trend === "slow" ? "flojo" : "fuerte"}`;
      return `${r.trend === "slow" ? "slow" : "busy"} ${WEEKDAY_NAMES_EN[r.weekday]}`;
    }
    case "fiesta":
      if (r.shopsClosed) {
        return locale === "es" ? `cierre por ${r.eventName} ${when(locale, r.daysUntil)}` : `closure for ${r.eventName} ${when(locale, r.daysUntil)}`;
      }
      if (r.trend === "slow") {
        return locale === "es" ? `menos ventas por ${r.eventName} ${when(locale, r.daysUntil)}` : `${r.eventName} slowdown ${when(locale, r.daysUntil)}`;
      }
      return locale === "es" ? `pico de ${r.eventName} ${when(locale, r.daysUntil)}` : `${r.eventName} spike ${when(locale, r.daysUntil)}`;
    case "no_sales":
      return locale === "es" ? "sin ventas en 7 días" : "no sales in 7 days";
    case "bad_crate":
      return locale === "es"
        ? `peso por caja mal (${fmtKg(r.grams, locale)}): cuento cajas de 10 kg`
        : `crate weight is wrong (${fmtKg(r.grams, locale)}): counted as 10 kg crates`;
  }
}

/**
 * "Buy 50 crates of X instead of 70 — 14 crates still in stock + slow Tuesday"
 * "Compra 50 cajas de X en vez de 70 — quedan 14 cajas en stock + martes flojo"
 */
export function forecastLine(locale: BotLocale, input: ForecastLineInput): string {
  const n = input.recommendedCrates;
  const head =
    locale === "es" ? `Compra ${n} ${crateWord(n, locale)} de ${input.productName}` : `Buy ${n} ${crateWord(n, locale)} of ${input.productName}`;
  const instead =
    input.baselineCrates !== null && input.baselineCrates !== n
      ? locale === "es"
        ? ` en vez de ${input.baselineCrates}`
        : ` instead of ${input.baselineCrates}`
      : "";
  const reasons = input.reasons.map((r) => forecastReasonText(locale, r));
  return `${head}${instead}${reasons.length > 0 ? ` — ${reasons.join(" + ")}` : ""}`;
}

/** A day in the next 4 on which the shops are closed (weekday 0 = Sunday). */
export interface ClosureDay {
  daysUntil: number;
  weekday: number;
  eventNames: readonly string[];
}

/** "jueves y viernes" / "Thursday, Friday and Saturday" */
function listWeekdays(locale: BotLocale, weekdays: readonly number[]): string {
  const names = weekdays.map((d) => (locale === "es" ? WEEKDAY_NAMES_ES[d] : WEEKDAY_NAMES_EN[d]));
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} ${locale === "es" ? "y" : "and"} ${names[names.length - 1]}`;
}

/** Splits closure days into runs of consecutive days. */
function consecutiveRuns(days: readonly ClosureDay[]): ClosureDay[][] {
  const runs: ClosureDay[][] = [];
  for (const day of [...days].sort((a, b) => a.daysUntil - b.daysUntil)) {
    const run = runs.at(-1);
    if (run && run[run.length - 1].daysUntil === day.daysUntil - 1) run.push(day);
    else runs.push([day]);
  }
  return runs;
}

/**
 * One line per run of closed days, so the owner buys ahead. A run starting tomorrow says
 * how many more days today's purchase must cover; a later one only says when it starts:
 *   "Cerrado el jueves y viernes (Jueves Santo, Viernes Santo): compra para 2 días más"
 *   "Closed Tuesday (Inmaculada Concepción) in 3 days"
 */
export function closureNotices(locale: BotLocale, days: readonly ClosureDay[]): string[] {
  return consecutiveRuns(days).map((run) => {
    const weekdays = listWeekdays(locale, run.map((d) => d.weekday));
    const names = [...new Set(run.flatMap((d) => d.eventNames))].join(", ");
    const n = run.length;
    if (run[0].daysUntil === 1) {
      return locale === "es"
        ? `Cerrado el ${weekdays} (${names}): compra para ${n} ${plural(n, "día", "días")} más`
        : `Closed ${weekdays} (${names}): buy for ${n} more ${plural(n, "day", "days")}`;
    }
    return locale === "es" ? `Cerrado el ${weekdays} (${names}) ${when(locale, run[0].daysUntil)}` : `Closed ${weekdays} (${names}) ${when(locale, run[0].daysUntil)}`;
  });
}

export function forecastTitle(locale: BotLocale, dateLabel: string, weekday: number): string {
  return locale === "es"
    ? `Compras ${dateLabel} (${WEEKDAY_NAMES_ES[weekday]})`
    : `Buying advice ${dateLabel} (${WEEKDAY_NAMES_EN[weekday]})`;
}

export function forecastClosedNote(locale: BotLocale, eventName: string): { title: string; body: string } {
  const nobody = eventName === NOT_OPENED_NAME;
  return locale === "es"
    ? { title: "Hoy cerrado", body: `(${nobody ? "no abre ninguna tienda" : eventName}). No hay recomendaciones de compra.` }
    : { title: "Closed today", body: `(${nobody ? "no shop opens" : eventName}). No buying recommendations.` };
}

/** What could not be worked out from the shops' own sales and stock (adviceFor), with the shops by name. */
export interface ForecastGaps {
  /** Shops with too few sales per product: each gets its part of the usual order. */
  onUsual: readonly string[];
  /** Of those, the ones whose counts stand in for some products, and how many. `noSales`: no shop has sales. */
  byCounts?: ReadonlyArray<{ shop: string; products: number }>;
  noSales?: boolean;
  /** No shop has them: the whole advice is the usual order. */
  nothingKnown: boolean;
  /** Shops with sales of their own whose stock nobody knows. */
  stockUnknown: readonly string[];
  /** The shops whose stock was taken off; null for all three. */
  stockOf: readonly string[] | null;
  /** With `nothingKnown`: the fiestas ahead that the usual order does not know of. */
  fiestas: ReadonlyArray<{ name: string; daysUntil: number }>;
}

export const NO_GAPS: ForecastGaps = { onUsual: [], nothingKnown: false, stockUnknown: [], stockOf: null, fiestas: [] };

const inEnglish = (names: readonly string[]) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

/** Said before the list, one sentence each: whose figures are not worked out, and what stands in for them. */
export function forecastGapNotes(locale: BotLocale, { onUsual, nothingKnown, stockUnknown, fiestas, byCounts = [], noSales = false }: ForecastGaps, hasUsual: boolean): string[] {
  const es = locale === "es";
  if (nothingKnown) {
    if (!hasUsual) return [es ? "Faltan ventas por producto y no hay pedido habitual: no se puede calcular la compra." : "Not enough sales per product and no usual order: there is nothing to work out."];
    return [
      es ? "Faltan ventas por producto para calcular la compra: pide tu pedido habitual." : "Not enough sales per product to work out the order: order as usual.",
      ...fiestas.map((f) => (es ? `${f.name} ${when(locale, f.daysUntil)}: tu pedido habitual no lo cuenta.` : `${f.name} ${when(locale, f.daysUntil)}: your usual order does not count on it.`)),
    ];
  }
  const notes: string[] = [];
  const products = (n: number) => `${n} ${es ? (n === 1 ? "producto" : "productos") : n === 1 ? "product" : "products"}`;
  const uncounted = onUsual.filter((s) => !byCounts.some((c) => c.shop === s));
  if (noSales && byCounts.length > 0) {
    const n = Math.max(...byCounts.map((c) => c.products));
    notes.push(es ? `Sin ventas por producto: ${products(n)} ${n === 1 ? "va" : "van"} por recuentos y los demás van con tu pedido habitual.` : `No sales per product: ${products(n)} go by what was counted and the rest are the usual order.`);
  } else {
    for (const c of byCounts) {
      notes.push(es ? `De ${shopsObject([c.shop])}, ${products(c.products)} según lo que contaron; el resto, tu pedido habitual.` : `For ${c.shop}, ${products(c.products)} by what was counted; the rest, the usual order.`);
    }
  }
  if (uncounted.length > 0 && !(noSales && byCounts.length > 0)) {
    const onUsual = uncounted;
    const one = onUsual.length === 1;
    notes.push(
      es
        ? `Faltan ventas por producto de ${shopsObject(onUsual)}: ${one ? "va" : "van"} con su parte de tu pedido habitual, y su stock no se resta.`
        : `Not enough sales per product for ${inEnglish(onUsual)}: ${one ? "it gets its" : "they get their"} share of your usual order, and ${one ? "its" : "their"} stock is not subtracted.`,
    );
  }
  if (stockUnknown.length > 0) {
    notes.push(
      es
        ? `No se sabe el stock de ${shopsObject(stockUnknown)}: no se resta, así que puede sobrar.`
        : `The stock of ${inEnglish(stockUnknown)} is not known: it is not subtracted, so some may be left over.`,
    );
  }
  return notes;
}

/** A line of the usual order: "6 cajas de Pera". */
export function forecastUsualLine(locale: BotLocale, crates: number, productName: string): string {
  return `${crates} ${crateWord(crates, locale)} ${locale === "es" ? "de" : "of"} ${productName}`;
}

/** `all`: every shop's demand was worked out. With one that was not, nobody can say that the usual order covers it. */
export function forecastNoChanges(locale: BotLocale, all = true): string {
  if (!all) return locale === "es" ? "Sin cambios: pide tu pedido habitual." : "No changes: order as usual.";
  return locale === "es"
    ? "Sin cambios: el pedido habitual cubre la demanda prevista."
    : "No changes: your usual order covers the expected demand.";
}

export function forecastFootnote(locale: BotLocale, stockOf: readonly string[] | null = null, byCounts = false): string {
  const average = locale === "es" ? (byCounts ? "Media de 7 días o de los recuentos" : "Media de 7 días") : byCounts ? "7-day average or shelf counts" : "7-day average";
  const base = locale === "es" ? `${average} × día de la semana × fiestas, +10 % de seguridad` : `${average} × weekday × fiestas, +10% safety buffer`;
  if (stockOf === null) return locale === "es" ? `${base}, menos el stock de las 3 tiendas.` : `${base}, minus stock across the 3 shops.`;
  if (stockOf.length === 0) return locale === "es" ? `${base}, sin restar stock.` : `${base}, with no stock subtracted.`;
  return locale === "es" ? `${base}, menos el stock de ${shopsObject(stockOf)}.` : `${base}, minus the stock of ${inEnglish(stockOf)}.`;
}

export function forecastMore(locale: BotLocale, count: number): string {
  return locale === "es" ? `+${count} más` : `+${count} more`;
}
