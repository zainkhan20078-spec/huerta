import { closedPhrase, closureReason } from "@/lib/calendar-names";
import { closesWeekly, NOT_OPENED_NAME, WEEKLY_CLOSURE_NAME, type ShopClosingDays } from "@/lib/closing-days";
import type { ShopId, TransferStatus } from "@/lib/contracts";
import { addMarginBases, marginPercent } from "@/lib/margin";
import { formatCount, roundHalfUp, toCents } from "@/lib/money";
import { bookedLater, shopDayWords, totalShopDays, type ShopDay } from "@/lib/shop-day";
import type { Shop } from "@/lib/shops";
import { addDays, formatLongDayEs, formatTimeMadrid, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
import { eur, figure, int, UNKNOWN } from "./figures";
import { shopsObject, shortShops, theShops, totalOf } from "./shop-words";
import type { Sum } from "./sum";

/**
 * §S7: today's sales per shop, and the week, from shop_day_sales() and nothing else. What nobody can
 * know (a shop that gives only its daily total, an open day without sales recorded) is null and reads
 * "s/d"; what did not happen is 0 and reads "–". Whatever a sum leaves out, the screen names. Days are
 * Europe/Madrid YYYY-MM-DD strings. Pure.
 */

/** Today and the seven days before it: the week, and the same weekday last week. */
export const DASHBOARD_DAYS = 8;
/** How many of them the week's table lists. */
const WEEK_DAYS = 7;

// What dashboard-data.ts reads and the page gets. Plain JSON only.

/** A transfer on the dashboard: one that waits for the owner, or that was decided a moment ago. */
export interface TransferDto {
  id: string;
  from_shop_id: ShopId;
  to_shop_id: ShopId;
  product_id: string;
  product_name: string;
  crates_requested: number;
  /** null: goods sold by unit, which have units_amount. */
  grams_amount: number | null;
  units_amount?: number;
  requested_at: string;
  requested_by: string | null;
  status: TransferStatus;
}

/** Today's lines of one shop × product charged at another price than the list price. */
export interface PriceMismatchDto {
  shop_id: number;
  product_id: string;
  product_name: string;
  sold_price_per_kg: number;
  list_price_per_kg: number;
  lines: number;
}

export interface DashboardDay {
  day: string;
  /** Why no shop opened: the holiday, or the week's day off. */
  closed: string | null;
  /** In the order of the shops. */
  shops: ShopDay[];
}

export interface DashboardSales {
  today: string;
  /** ISO time of the figures. */
  asOf: string;
  shops: readonly Shop[];
  /** Newest first: today and the seven days before it, every shop in each. */
  days: readonly DashboardDay[];
  /** Shops where "Ventas de la balanza" is on: their total comes when they close. */
  typesTotals: readonly number[];
}

export interface DashboardDto extends DashboardSales {
  shops: Shop[];
  days: DashboardDay[];
  typesTotals: number[];
  /** Some shop's weekly closing days are not set. */
  closingDaysUnset: boolean;
  priceMismatches: PriceMismatchDto[];
  draftCount: number;
}

export interface DashboardInputs {
  today: string;
  shops: readonly Shop[];
  /** shop_day_sales() of the days asked for. */
  days: readonly ShopDay[];
  /** Days on which every shop is closed, with the calendar's name for it. */
  closures: ReadonlyMap<string, string>;
  closingDays: readonly ShopClosingDays[];
}

/** A row the database did not send: nothing is known of it. */
const noRow = (shopId: number, day: string, today: string): ShopDay => ({
  shop_id: shopId, day, state: "missing", opening: "unset", today: day === today, first_record: null, part_day: false, sells_on: "till",
  revenue: null, tickets: null, booking_id: null, covers_from: null, covers_to: null, scale_unused: false, lines: 0,
  gross_margin_eur: null, margin: null, cost_known_revenue: null, lines_without_cost: 0,
});

/** Every day with every shop, newest first. */
export function buildDashboardDays({ today, shops, days, closures, closingDays }: DashboardInputs): DashboardDay[] {
  return Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
    const day = addDays(today, -i);
    const rows = shops.map((shop) => days.find((d) => d.day === day && d.shop_id === shop.id) ?? noRow(shop.id, day, today));
    let closed: string | null = null;
    if (rows.length > 0 && rows.every((r) => r.state === "closed")) {
      closed = closures.get(day) ?? (shops.some((s) => closesWeekly(closingDays, s.id, day)) ? WEEKLY_CLOSURE_NAME : NOT_OPENED_NAME);
    }
    return { day, closed, shops: rows };
  });
}

/** What the sums are made of. A closed shop sold nothing. */
interface DayFigures {
  revenueCents: number | null;
  tickets: number | null;
  marginCents: number | null;
  /** The takings with a known cost and their unrounded margin, in euros: the base of margin %. */
  costedCents: number | null;
  costedMargin: number;
}

const cents = (amount: number | null): number | null => (amount === null ? null : toCents(amount));
const figuresOf = (d: ShopDay): DayFigures =>
  d.state === "closed"
    ? { revenueCents: 0, tickets: 0, marginCents: 0, costedCents: 0, costedMargin: 0 }
    : { revenueCents: cents(d.revenue), tickets: d.tickets, marginCents: cents(d.gross_margin_eur), costedCents: cents(d.cost_known_revenue), costedMargin: d.margin ?? 0 };

/** The known ones added up; null when none is. */
function add(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((acc, v) => acc + v, 0);
}

/** One figure over another, from the shops of which both are known, never an average of averages; null when nobody knows, 0 when nothing was sold. */
function ratio(figures: readonly DayFigures[], over: (f: DayFigures) => number | null, under: (f: DayFigures) => number | null): number | null {
  const both = figures.filter((f) => over(f) !== null && under(f) !== null);
  if (both.length === 0) return null;
  const base = add(both.map(under)) ?? 0;
  return base === 0 ? 0 : roundHalfUp((add(both.map(over)) ?? 0) / base, 0);
}

export const revenueOf = (days: readonly ShopDay[]) => add(days.map((d) => figuresOf(d).revenueCents));
const ticketsOf = (days: readonly ShopDay[]) => add(days.map((d) => figuresOf(d).tickets));
const marginOf = (days: readonly ShopDay[]) => add(days.map((d) => figuresOf(d).marginCents));
/** The average ticket, in cents. */
export const averageOf = (days: readonly ShopDay[]) => ratio(days.map(figuresOf), (f) => f.revenueCents, (f) => f.tickets);
/** Margin % (src/lib/margin.ts), rounded to whole percent for the screen. Unknown when something sold but nothing has a cost. */
export function marginPercentOf(days: readonly ShopDay[]): number | null {
  const figures = days.map(figuresOf);
  const known = figures.filter((f) => f.costedCents !== null);
  if (known.length === 0) return null;
  const percent = marginPercent(addMarginBases(known.map((f) => ({ margin: f.costedMargin, takingsCents: f.costedCents ?? 0 }))));
  if (percent !== null) return roundHalfUp(percent, 0);
  // 0 % only when nobody sold anything: sales of unknown margin make the percentage unknown.
  return (add(figures.map((f) => f.revenueCents)) ?? 0) === 0 ? 0 : null;
}

/** "El margen no cuenta 3 líneas sin coste.", or nothing. */
function leftOutNote(days: readonly ShopDay[]): string[] {
  // Of a day that is only a total there is no margin at all: that is said apart.
  const lines = days.reduce((acc, d) => acc + (d.state === "total" ? 0 : d.lines_without_cost), 0);
  return lines === 0 ? [] : [`El margen no cuenta ${formatCount(lines, { one: "línea sin coste", other: "líneas sin coste" })}.`];
}

/** Whether anything is known to have been sold. */
export const sold = (day: DashboardDay): boolean => (revenueOf(day.shops) ?? 0) > 0;

/** The first day anything was recorded in a shop; null before there is anything. */
export function firstRecord({ days }: DashboardSales): string | null {
  return days[0].shops.reduce<string | null>((first, d) => (d.first_record !== null && (first === null || d.first_record < first) ? d.first_record : first), null);
}

/** The days the week's table lists, from the first record on. None while that is today. */
function weekDays(sales: DashboardSales): readonly DashboardDay[] {
  const first = firstRecord(sales);
  if (first === null || first >= sales.today) return [];
  return sales.days.slice(0, WEEK_DAYS).filter((d) => d.day >= first);
}

const weekdayName = (day: string) => WEEKDAY_NAMES_ES[weekdayOf(day)];
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "Domingo 27" */
const dayName = (day: string) => `${capital(weekdayName(day))} ${Number(day.slice(8, 10))}`;
/** "el sábado 26" */
const onDay = (day: string) => `el ${weekdayName(day)} ${Number(day.slice(8, 10))}`;
const spanishList = new Intl.ListFormat("es-ES", { type: "conjunction" });

const nameOf = (sales: DashboardSales, shopId: number) => sales.shops.find((s) => s.id === shopId)?.name ?? `Tienda ${shopId}`;
const namesOf = (sales: DashboardSales, ids: readonly number[]) => ids.map((id) => nameOf(sales, id));
/** Some shop sells on its scale: a sum may then be of some shops only. */
const anyScale = (sales: DashboardSales) => sales.days[0].shops.some((d) => d.sells_on === "scale");

/** What the "Hoy" section shows: today's sum, last week before the first sale, or the last day of trade on a closed day. */
export type TodayState = { kind: "sold"; day: DashboardDay } | { kind: "not_yet" } | { kind: "closed"; reason: string; last: DashboardDay | null };

export function todayState({ days }: DashboardSales): TodayState {
  const [today] = days;
  if (today.closed !== null) return { kind: "closed", reason: closureReason(today.closed), last: days.find(sold) ?? null };
  return sold(today) ? { kind: "sold", day: today } : { kind: "not_yet" };
}

/** What to say of the shops that sell on their scale and have no total today. */
function scaleSentences(sales: DashboardSales, shops: readonly ShopDay[], typed: boolean): string[] {
  const names = namesOf(sales, shops.filter((d) => sales.typesTotals.includes(d.shop_id) === typed).map((d) => d.shop_id));
  if (names.length === 0) return [];
  const many = names.length > 1;
  const who = names.length === sales.shops.length && many ? `Las ${names.length} tiendas` : theShops(names);
  return [`${who} ${many ? "venden" : "vende"} en la balanza: ${typed ? "su total se apunta al cerrar" : "no hay datos de sus ventas"}.`];
}

/** The line under the title. */
export function todaySentence(sales: DashboardSales): string {
  const state = todayState(sales);
  const today = sales.days[0].shops;
  const scale = today.filter((d) => d.sells_on === "scale" && d.state === "missing");
  // Before the first sale the total to come is news; with a sum on the screen the sum says it.
  if (state.kind === "sold") return [`Hasta las ${formatTimeMadrid(sales.asOf)}.`, ...scaleSentences(sales, scale, false)].join(" ");
  if (state.kind === "not_yet") {
    const tills = today.filter((d) => d.sells_on === "till" && d.state !== "closed");
    const silent = namesOf(sales, tills.filter((d) => d.state === "missing").map((d) => d.shop_id));
    const out: string[] = [];
    if (scale.length === 0) {
      out.push(silent.length === 0 ? "Todavía no hay ventas hoy." : "Hoy no hay ningún ticket: no hay datos de ventas.");
    } else if (silent.length > 0) {
      out.push(`${theShops(silent)} no ${silent.length > 1 ? "tienen" : "tiene"} ningún ticket hoy: no hay datos de sus ventas.`);
    } else if (tills.length > 0) {
      out.push(`Todavía no hay ventas hoy en ${shopsObject(namesOf(sales, tills.map((d) => d.shop_id)))}.`);
    }
    return [...out, ...scaleSentences(sales, scale, true), ...scaleSentences(sales, scale, false)].join(" ");
  }
  const why = sales.days[0].closed === NOT_OPENED_NAME ? "Hoy no abrió ninguna tienda." : `Cerrado hoy por ${state.reason}.`;
  return `${why}${state.last === null ? "" : ` El último día de venta fue el ${formatLongDayEs(state.last.day)}.`}`;
}

/** A shop's money as a term of the sum, or the words that stand for it. */
function moneyTerm(sales: DashboardSales, d: ShopDay): { value: string; words?: boolean } {
  // On the slate a closed shop keeps its dash.
  const words = d.state === "closed" ? null : shopDayWords(d, sales.typesTotals.includes(d.shop_id));
  return words === null ? { value: figure(figuresOf(d).revenueCents, eur) } : { value: words, words: true };
}

/** A day's sales as the sum of the shops, its result naming those left out: "Hoy, sin la 3". */
export function daySum(sales: DashboardSales, day: DashboardDay): Sum {
  const without = totalShopDays(day.shops).revenueWithout;
  const label = day.day === sales.today ? "Hoy" : dayName(day.day);
  return {
    terms: sales.shops.map((shop, i) => ({ label: shop.name, sign: i === 0 ? "" : "+", ...moneyTerm(sales, day.shops[i]) })),
    result: { label: without.length === 0 ? label : `${label}, sin ${shortShops(namesOf(sales, without))}`, value: figure(revenueOf(day.shops), eur), unit: "€" },
  };
}

/** The head of what adds the shops up: "Las 3" while every shop is on its till and in the sum. */
function headOf(sales: DashboardSales, counted: readonly string[]): string {
  const all = sales.shops.map((s) => s.name);
  const every = counted.length === 0 || counted.length === all.length;
  if (!anyScale(sales)) return totalOf(every ? all : counted, all.length);
  return every ? "Total" : `Total ${totalOf(counted, all.length)}`;
}

/**
 * The last line of the table of shops adds one set of them, the same in every column, and is named
 * after it: those whose money is known on each of the days the table sets side by side.
 */
function countedShops(sales: DashboardSales, days: readonly DashboardDay[]): number[] {
  const without = new Set(days.flatMap((day) => totalShopDays(day.shops).revenueWithout));
  return sales.shops.map((s) => s.id).filter((id) => !without.has(id));
}

/** The days a table of `day` sets side by side: today stands beside the same weekday last week. */
const beside = (sales: DashboardSales, day: DashboardDay) => (day.day === sales.today ? [day, sales.days[WEEK_DAYS]] : [day]);
/** Before the first sale: that weekday and yesterday. */
const earlier = (sales: DashboardSales) => [sales.days[WEEK_DAYS], sales.days[1]];

export function togetherHead(sales: DashboardSales): string {
  const state = todayState(sales);
  const days = state.kind === "not_yet" ? earlier(sales) : beside(sales, state.kind === "sold" ? state.day : (state.last ?? sales.days[0]));
  return headOf(sales, namesOf(sales, countedShops(sales, days)));
}

/** One figure of every shop, then of the shops together. Its unit is in the label. */
export interface Measure {
  label: string;
  cells: string[];
  total: string;
}

const measure = (label: string, day: DashboardDay, counted: readonly number[], pick: (days: readonly ShopDay[]) => number | null, format: (value: number) => string): Measure => ({
  label,
  cells: day.shops.map((d) => figure(pick([d]), format)),
  total: figure(pick(day.shops.filter((d) => counted.includes(d.shop_id))), format),
});

/** What the sales of a day are made of; today's, beside the same weekday last week. */
export function dayMeasures(sales: DashboardSales, day: DashboardDay): Measure[] {
  const lastWeek = sales.days[WEEK_DAYS];
  const counted = countedShops(sales, beside(sales, day));
  return [
    measure("Tickets", day, counted, ticketsOf, int),
    measure("Ticket medio, €", day, counted, averageOf, eur),
    measure("Margen, €", day, counted, marginOf, eur),
    measure("Margen sobre venta, %", day, counted, marginPercentOf, int),
    ...(day.day === sales.today ? [measure(`${capital(weekdayName(lastWeek.day))} pasado, todo el día, €`, lastWeek, counted, revenueOf, eur)] : []),
  ];
}

/** Before the first sale: what the shops took a week ago and yesterday. */
export function beforeFirstSale(sales: DashboardSales): Measure[] {
  const [lastWeek, yesterday] = earlier(sales);
  const counted = countedShops(sales, [lastWeek, yesterday]);
  return [measure(`El ${weekdayName(lastWeek.day)} pasado, €`, lastWeek, counted, revenueOf, eur), measure(`Ayer, ${weekdayName(yesterday.day)}, €`, yesterday, counted, revenueOf, eur)];
}

const UNKNOWN_NOTE = "«s/d» es sin datos: el total solo suma las tiendas que los tienen.";
const marginUnknown = (days: readonly ShopDay[]) => days.some((d) => d.state === "detail" && d.gross_margin_eur === null);

/** What the days shown do not tell, shop by shop. `days`: newest first. */
function knownNotes(sales: DashboardSales, days: readonly DashboardDay[]): string[] {
  const rows = (i: number) => days.map((d) => d.shops[i]);
  const names = (test: (d: ShopDay) => boolean) => sales.shops.filter((_, i) => rows(i).some(test)).map((s) => s.name);
  const out: string[] = [];

  const isTotal = (d: ShopDay) => d.state === "total" && d.tickets === null;
  // A shop may have its sales by product on some of the days: those do count, and are told apart from the others.
  const some = sales.shops.flatMap((shop, i) => {
    const [total, detail] = [rows(i).filter(isTotal), rows(i).filter((d) => d.state === "detail")];
    return total.length > 0 && detail.length > 0 ? [{ name: shop.name, total, detail }] : [];
  });
  const totalOnly = names(isTotal).filter((n) => !some.some((s) => s.name === n));
  if (totalOnly.length === sales.shops.length && totalOnly.length > 1) out.push(`De las ${totalOnly.length} tiendas solo se sabe el total: no hay datos de tickets ni de margen.`);
  else if (totalOnly.length > 0) out.push(`De ${shopsObject(totalOnly)} solo se sabe el total: los tickets y el margen no ${totalOnly.length > 1 ? "las" : "la"} cuentan.`);
  const scaleRows = names((d) => d.state === "detail" && d.booking_id !== null && d.tickets === null).filter((n) => !totalOnly.includes(n));
  for (const { name, total, detail } of some) {
    const who = shopsObject([name]);
    const list = (of: readonly ShopDay[]) => spanishList.format(of.map((d) => onDay(d.day)));
    out.push(
      detail.length < total.length
        ? `De ${who} solo se sabe el total, menos ${list(detail)}: los demás días los tickets y el margen no la cuentan.`
        : `De ${who} solo se sabe el total ${list(total)}: ${total.length > 1 ? "esos días" : "ese día"} los tickets y el margen no la cuentan.`,
    );
  }
  if (scaleRows.length > 0) out.push(`De ${shopsObject(scaleRows)} no se sabe el número de tickets.`);

  // Today's total of a scale shop is still to come: the line under the title and the sum say so.
  const eligible = (d: ShopDay) => d.state !== "closed" && !(d.today && d.sells_on === "scale");
  const unsure = (d: ShopDay) => d.state === "missing" && d.sells_on === "till" && d.opening === "unset" && d.first_record !== null && d.day >= d.first_record;
  const lost = sales.shops.map((shop, i) => {
    const open = rows(i).filter(eligible);
    const missing = open.filter((d) => d.revenue === null && !bookedLater(d));
    return { name: shop.name, open: open.length, all: missing.length, days: missing.filter((d) => !unsure(d)), unsure: missing.filter(unsure) };
  });
  const whole = lost.filter((s) => s.all > 1 && s.all === s.open && s.unsure.length === 0);
  const listed = lost.filter((s) => s.days.length > 0 && !whole.includes(s)).sort((a, b) => b.days[0].day.localeCompare(a.days[0].day));
  if (listed.length > 0) {
    const what = listed.map((s) => `${s.name} ${spanishList.format(s.days.map((d) => (d.today ? "hoy" : onDay(d.day))))}`).join("; ");
    const one = listed.length === 1 && listed[0].days.length === 1;
    out.push(`Sin datos de ventas (s/d): ${what}. ${one ? "El total de ese día no la cuenta." : `Esos totales no ${listed.length > 1 ? "las" : "la"} cuentan.`}`);
  }
  if (whole.length > 0) {
    const who = whole.map((s) => s.name);
    out.push(`${theShops(who)} no ${who.length > 1 ? "tienen" : "tiene"} datos de ventas estos días.`);
  }
  for (const s of lost) {
    if (s.unsure.length > 0) out.push(`No se sabe si ${shopsObject([s.name])} abrió ${spanishList.format(s.unsure.map((d) => onDay(d.day)))}.`);
  }

  for (const day of days) {
    for (const d of day.shops) {
      if (d.state !== "total" || d.revenue === null || d.covers_from === null || d.covers_from >= d.day) continue;
      out.push(`El total de ${shopsObject([nameOf(sales, d.shop_id)])} del ${weekdayName(d.day)} ${Number(d.day.slice(8, 10))} es de dos días, con ${onDay(d.covers_from)}.`);
    }
    const partly = day.shops.filter((d) => d.part_day).map((d) => nameOf(sales, d.shop_id));
    if (partly.length > 0) out.push(`${capital(onDay(day.day))} la caja de ${shortShops(partly)} estuvo apagada parte del día: faltan ventas.`);
  }
  return out;
}

/** What a dash, an "s/d" or a sum among today's figures means, where the screen does not say it elsewhere. */
export function todayNotes(sales: DashboardSales, measures: readonly Measure[]): string[] {
  const [today, yesterday] = sales.days;
  const lastWeek = sales.days[WEEK_DAYS];
  const state = todayState(sales);
  const out: string[] = [];
  const shut = (name: string) => (name === NOT_OPENED_NAME ? "no abrió ninguna tienda" : `se cerró por ${closureReason(name)}`);
  if (today.closed === null && lastWeek.closed !== null) out.push(`El ${weekdayName(lastWeek.day)} pasado ${shut(lastWeek.closed)}.`);
  if (state.kind === "not_yet" && yesterday.closed !== null) out.push(`Ayer ${shut(yesterday.closed)}.`);
  if (measures.length === 0) return out;
  // With a week under it, the week says what today does not tell.
  if (weekDays(sales).length === 0) out.push(...knownNotes(sales, [today]));
  if (state.kind !== "not_yet" && marginUnknown((state.kind === "sold" ? state.day : (state.last ?? today)).shops)) out.push(UNKNOWN_NOTE);
  if (state.kind !== "not_yet") out.push(...leftOutNote(today.shops));
  return out;
}

/** The latest day on which a shop that should have sales has none: the one to go and close. */
export function missingDay(sales: DashboardSales): string | null {
  const owed = (d: ShopDay) =>
    d.state !== "closed" && d.revenue === null && !bookedLater(d) && d.first_record !== null && d.day >= d.first_record && (d.sells_on === "scale" || d.opening === "open");
  return weekDays(sales).find((day) => day.day < sales.today && day.shops.some(owed))?.day ?? null;
}

export type WeekMeasure = "revenue" | "margin" | "tickets";
export const WEEK_MEASURES: ReadonlyArray<{ value: WeekMeasure; label: string }> = [
  { value: "revenue", label: "Ventas, €" },
  { value: "margin", label: "Margen, €" },
  { value: "tickets", label: "Tickets" },
];

type Pick = (days: readonly ShopDay[]) => number | null;
/** What each one shows, and the figure that explains it beside the total. */
const WEEK: Record<WeekMeasure, { pick: Pick; format: (n: number) => string; beside: { head: string; pick: Pick; format: (n: number) => string } }> = {
  revenue: { pick: revenueOf, format: eur, beside: { head: "Margen, €", pick: marginOf, format: eur } },
  margin: { pick: marginOf, format: eur, beside: { head: "Margen sobre venta, %", pick: marginPercentOf, format: int } },
  tickets: { pick: ticketsOf, format: int, beside: { head: "Ticket medio, €", pick: averageOf, format: eur } },
};

export interface WeekRow {
  day: string;
  /** "Domingo 27", and "Dom 27" where there is no room. */
  label: string;
  short: string;
  /** "Cerrado por Navidad": the figures give way to it. */
  closed: string | null;
  cells: string[];
  total: string;
  beside: string;
}

export interface WeekTable {
  totalHead: string;
  besideHead: string;
  rows: WeekRow[];
  notes: string[];
}

/** The last seven days, newest first, in one of the three measures. */
export function weekTable(sales: DashboardSales, by: WeekMeasure): WeekTable {
  const { pick, format, beside } = WEEK[by];
  const days = weekDays(sales);
  const cell = (d: ShopDay) => {
    // The words about the money stand in its view only; a closed shop says so in all three.
    const words = d.state === "closed" || by === "revenue" ? shopDayWords(d, sales.typesTotals.includes(d.shop_id)) : null;
    return words ?? figure(pick([d]), format);
  };
  const rows = days.map((d): WeekRow => {
    const name = dayName(d.day);
    return {
      day: d.day,
      label: d.day === sales.today ? "Hoy" : name,
      short: d.day === sales.today ? "Hoy" : `${name.slice(0, 3)} ${Number(d.day.slice(8, 10))}`,
      closed: d.closed === null ? null : closedPhrase(d.closed),
      cells: d.shops.map(cell),
      total: figure(pick(d.shops), format),
      beside: figure(beside.pick(d.shops), beside.format),
    };
  });
  // A shop unknown all week is in no total: the head says which ones are.
  const counted = sales.shops.filter((_, i) => days.some((d) => d.shops[i].state !== "closed" && d.shops[i].revenue !== null));
  const shown = days.flatMap((d) => d.shops);
  const notes = knownNotes(sales, days);
  if (by === "margin") {
    if (marginUnknown(shown)) notes.push(UNKNOWN_NOTE);
    notes.push(...leftOutNote(shown));
  }
  return { totalHead: headOf(sales, counted.map((s) => s.name)), besideHead: beside.head, rows, notes };
}

/** A cell that says nothing is known, to be drawn quietly. */
export const isQuiet = (text: string): boolean => text === UNKNOWN || /^(cerrada|total al cerrar|con el \d+)$/.test(text);

