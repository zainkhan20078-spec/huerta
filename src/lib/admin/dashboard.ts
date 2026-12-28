import { closedPhrase, closureReason } from "@/lib/calendar-names";
import { closesWeekly, NOT_OPENED_NAME, WEEKLY_CLOSURE_NAME, type ShopClosingDays } from "@/lib/closing-days";
import type { ShopId, TransferStatus } from "@/lib/contracts";
import { addMarginBases, marginPercent } from "@/lib/margin";
import { formatCount, roundHalfUp, toCents } from "@/lib/money";
import { shopDayState } from "@/lib/shop-day";
import type { Shop } from "@/lib/shops";
import { addDays, formatLongDayEs, formatTimeMadrid, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
import { eur, figure, int, NOTHING, UNKNOWN } from "./figures";
import { totalOf } from "./shop-words";
import type { Sum } from "./sum";

/**
 * §S7: today's sales per shop, and the week. What nobody can know (a shop that gives only its
 * daily total, an open day without sales recorded) is null and reads "s/d"; what did not happen
 * is 0 and reads "–". Days are Europe/Madrid YYYY-MM-DD strings. Pure.
 */

/** Today and the seven days before it: the week, and the same weekday last week. */
export const DASHBOARD_DAYS = 8;
/** How many of them the week's table lists. */
const WEEK_DAYS = 7;

// What dashboard-data.ts reads and the page gets. Plain JSON only.

export interface DailyShopSalesDto {
  day: string;
  shop_id: ShopId;
  tickets: number;
  revenue: number;
  avg_basket: number;
  /** Over the lines that have a cost; null when none has one. */
  gross_margin_eur: number | null;
}

/** A transfer on the dashboard: one that waits for the owner, or that was decided a moment ago. */
export interface TransferDto {
  id: string;
  from_shop_id: ShopId;
  to_shop_id: ShopId;
  product_id: string;
  product_name: string;
  crates_requested: number;
  grams_amount: number;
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

export interface DashboardDto {
  today: string;
  /** ISO time of the figures. */
  asOf: string;
  shops: Shop[];
  /** Newest first: today and the seven days before it, every shop in each. */
  days: DashboardDay[];
  priceMismatches: PriceMismatchDto[];
  draftCount: number;
}

export interface DayFigures {
  revenueCents: number | null;
  tickets: number | null;
  marginCents: number | null;
  /** The takings with a known cost and their unrounded margin, in euros: the base of margin %. */
  costedCents: number | null;
  costedMargin: number;
  /** Lines without a cost, left out of the margin and of its percentage. */
  linesWithoutCost: number;
}

export interface DashboardDay {
  day: string;
  /** Why no shop opened: the holiday, or the week's day off. */
  closed: string | null;
  /** In the order of the shops. */
  shops: DayFigures[];
}

const NOT_SOLD: DayFigures = { revenueCents: 0, tickets: 0, marginCents: 0, costedCents: 0, costedMargin: 0, linesWithoutCost: 0 };
const NOT_KNOWN: DayFigures = { revenueCents: null, tickets: null, marginCents: null, costedCents: null, costedMargin: 0, linesWithoutCost: 0 };

export interface DashboardInputs {
  today: string;
  shops: readonly Shop[];
  /** daily_shop_sales() of the days asked for. */
  sales: readonly DailyShopSalesDto[];
  /** daily_costed_sales() of the same days. */
  costed: ReadonlyArray<{ day: string; shop_id: number; cost_known_revenue: number; margin: number; lines_without_cost: number }>;
  /** Days on which every shop is closed, with the calendar's name for it. */
  closures: ReadonlyMap<string, string>;
  closingDays: readonly ShopClosingDays[];
  /** Days of which a shop gave only the total. Nothing records one yet. */
  totals?: ReadonlyArray<{ day: string; shop_id: number; revenue: number }>;
  /** Shops whose till is off now, or was for part of today: today without a ticket, their sales are not known. */
  tillOff?: readonly number[];
  /** Days the owner said a shop did not open. */
  notOpened?: ReadonlyArray<{ day: string; shop_id: number }>;
}

/** Why every shop was shut that day, or null when one was open. */
function allClosed(holiday: string | null, reasons: ReadonlyArray<string | null>): string | null {
  if (holiday !== null) return holiday;
  if (reasons.length === 0 || reasons.includes(null)) return null;
  return reasons.includes(WEEKLY_CLOSURE_NAME) ? WEEKLY_CLOSURE_NAME : NOT_OPENED_NAME;
}

/** Every day with every shop, newest first. */
export function buildDashboardDays({ today, shops, sales, costed, closures, closingDays, totals = [], tillOff = [], notOpened = [] }: DashboardInputs): DashboardDay[] {
  return Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
    const day = addDays(today, -i);
    const holiday = closures.get(day) ?? null;
    const reasons = shops.map(
      (shop) => holiday ?? (closesWeekly(closingDays, shop.id, day) ? WEEKLY_CLOSURE_NAME : notOpened.some((n) => n.day === day && n.shop_id === shop.id) ? NOT_OPENED_NAME : null),
    );
    const figures = shops.map((shop, s): DayFigures => {
      const row = sales.find((s) => s.day === day && s.shop_id === shop.id);
      const total = totals.find((t) => t.day === day && t.shop_id === shop.id);
      const cost = costed.find((c) => c.day === day && c.shop_id === shop.id);
      const running = day === today && !tillOff.includes(shop.id);
      switch (shopDayState({ tickets: row?.tickets ?? 0, closed: reasons[s] !== null, totalOnly: total !== undefined, running })) {
        case "detail":
          return row === undefined
            ? NOT_KNOWN
            : {
                revenueCents: toCents(row.revenue),
                tickets: row.tickets,
                marginCents: row.gross_margin_eur === null ? null : toCents(row.gross_margin_eur),
                costedCents: cost ? toCents(cost.cost_known_revenue) : null,
                costedMargin: cost?.margin ?? 0,
                linesWithoutCost: cost?.lines_without_cost ?? 0,
              };
        case "total":
          return { ...NOT_KNOWN, revenueCents: toCents(total?.revenue ?? 0) };
        case "closed":
        case "not_yet":
          return NOT_SOLD;
        case "missing":
          return NOT_KNOWN;
      }
    });
    return { day, closed: figures.every((f) => f.tickets === 0) ? allClosed(holiday, reasons) : null, shops: figures };
  });
}

/** The known ones added up; null when none is. */
function add(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((acc, v) => acc + v, 0);
}

/** One figure over another, from the shops of which both are known, never an average of averages; null when nobody knows, 0 when nothing was sold. */
function ratio(figures: readonly DayFigures[], over: (f: DayFigures) => number | null, under: (f: DayFigures) => number | null, factor = 1): number | null {
  const both = figures.filter((f) => over(f) !== null && under(f) !== null);
  if (both.length === 0) return null;
  const base = add(both.map(under)) ?? 0;
  return base === 0 ? 0 : roundHalfUp(((add(both.map(over)) ?? 0) / base) * factor, 0);
}

export const revenueOf = (figures: readonly DayFigures[]) => add(figures.map((f) => f.revenueCents));
const ticketsOf = (figures: readonly DayFigures[]) => add(figures.map((f) => f.tickets));
const marginOf = (figures: readonly DayFigures[]) => add(figures.map((f) => f.marginCents));
/** The average ticket, in cents. */
export const averageOf = (figures: readonly DayFigures[]) => ratio(figures, (f) => f.revenueCents, (f) => f.tickets);
/** Margin % (src/lib/margin.ts), rounded to whole percent for the screen. Unknown when something sold but nothing has a cost. */
export function marginPercentOf(figures: readonly DayFigures[]): number | null {
  const known = figures.filter((f) => f.costedCents !== null);
  if (known.length === 0) return null;
  const percent = marginPercent(addMarginBases(known.map((f) => ({ margin: f.costedMargin, takingsCents: f.costedCents ?? 0 }))));
  if (percent !== null) return roundHalfUp(percent, 0);
  // 0 % only when nobody sold anything: sales of unknown margin make the percentage unknown.
  return (add(figures.map((f) => f.revenueCents)) ?? 0) === 0 ? 0 : null;
}

/** "El margen no cuenta 3 líneas sin coste.", or nothing. */
function leftOutNote(figures: readonly DayFigures[]): string[] {
  const lines = figures.reduce((acc, f) => acc + f.linesWithoutCost, 0);
  return lines === 0 ? [] : [`El margen no cuenta ${formatCount(lines, { one: "línea sin coste", other: "líneas sin coste" })}.`];
}

/** Whether anything is known to have been sold. */
export const sold = (day: DashboardDay): boolean => (revenueOf(day.shops) ?? 0) > 0;

const weekdayName = (day: string) => WEEKDAY_NAMES_ES[weekdayOf(day)];
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "Domingo 27" */
const dayName = (day: string) => `${capital(weekdayName(day))} ${Number(day.slice(8, 10))}`;

export interface DashboardSales {
  today: string;
  /** ISO time of the figures. */
  asOf: string;
  shops: readonly Shop[];
  days: readonly DashboardDay[];
}

/** What the "Hoy" section shows: today's sum, last week before the first sale, or the last day of trade on a closed day. */
export type TodayState = { kind: "sold"; day: DashboardDay } | { kind: "not_yet" } | { kind: "closed"; reason: string; last: DashboardDay | null };

export function todayState({ days }: DashboardSales): TodayState {
  const [today] = days;
  if (today.closed !== null) return { kind: "closed", reason: closureReason(today.closed), last: days.find(sold) ?? null };
  return sold(today) ? { kind: "sold", day: today } : { kind: "not_yet" };
}

/** The line under the title. */
export function todaySentence(sales: DashboardSales): string {
  const state = todayState(sales);
  if (state.kind === "sold") return `Hasta las ${formatTimeMadrid(sales.asOf)}.`;
  if (state.kind === "not_yet") return "Todavía no hay ventas hoy.";
  const why = sales.days[0].closed === NOT_OPENED_NAME ? "Hoy no abrió ninguna tienda." : `Cerrado hoy por ${state.reason}.`;
  return `${why}${state.last === null ? "" : ` El último día de venta fue el ${formatLongDayEs(state.last.day)}.`}`;
}

/** A day's sales as the sum of the shops. */
export function daySum(sales: DashboardSales, day: DashboardDay): Sum {
  return {
    terms: sales.shops.map((shop, i) => ({ label: shop.name, sign: i === 0 ? "" : "+", value: figure(day.shops[i].revenueCents, eur) })),
    result: { label: day.day === sales.today ? "Hoy" : dayName(day.day), value: figure(revenueOf(day.shops), eur), unit: "€" },
  };
}

/** One figure of every shop, then of the shops together. Its unit is in the label. */
export interface Measure {
  label: string;
  cells: string[];
  total: string;
}

const measure = (label: string, day: DashboardDay, pick: (figures: readonly DayFigures[]) => number | null, format: (value: number) => string): Measure => ({
  label,
  cells: day.shops.map((f) => figure(pick([f]), format)),
  total: figure(pick(day.shops), format),
});

/** What the sales of a day are made of; today's, beside the same weekday last week. */
export function dayMeasures(sales: DashboardSales, day: DashboardDay): Measure[] {
  const lastWeek = sales.days[WEEK_DAYS];
  return [
    measure("Tickets", day, ticketsOf, int),
    measure("Ticket medio, €", day, averageOf, eur),
    measure("Margen, €", day, marginOf, eur),
    measure("Margen, %", day, marginPercentOf, int),
    ...(day.day === sales.today ? [measure(`${capital(weekdayName(lastWeek.day))} pasado, todo el día, €`, lastWeek, revenueOf, eur)] : []),
  ];
}

/** Before the first sale: what the shops took a week ago and yesterday. */
export function beforeFirstSale(sales: DashboardSales): Measure[] {
  const [, yesterday] = sales.days;
  const lastWeek = sales.days[WEEK_DAYS];
  return [measure(`El ${weekdayName(lastWeek.day)} pasado, €`, lastWeek, revenueOf, eur), measure(`Ayer, ${weekdayName(yesterday.day)}, €`, yesterday, revenueOf, eur)];
}

/** What a dash or an "s/d" among today's figures means, where the table does not say it. */
export function todayNotes(sales: DashboardSales, measures: readonly Measure[]): string[] {
  const [today, yesterday] = sales.days;
  const lastWeek = sales.days[WEEK_DAYS];
  const out: string[] = [];
  const shut = (name: string) => (name === NOT_OPENED_NAME ? "no abrió ninguna tienda" : `se cerró por ${closureReason(name)}`);
  if (today.closed === null && lastWeek.closed !== null) out.push(`El ${weekdayName(lastWeek.day)} pasado ${shut(lastWeek.closed)}.`);
  if (todayState(sales).kind === "not_yet" && yesterday.closed !== null) out.push(`Ayer ${shut(yesterday.closed)}.`);
  if (measures.some((m) => m.cells.includes(UNKNOWN))) out.push(UNKNOWN_NOTE);
  out.push(...leftOutNote(today.shops));
  return out;
}

const UNKNOWN_NOTE = "«s/d» es sin datos: el total solo suma las tiendas que los tienen.";

export type WeekMeasure = "revenue" | "margin" | "tickets";
export const WEEK_MEASURES: ReadonlyArray<{ value: WeekMeasure; label: string }> = [
  { value: "revenue", label: "Ventas, €" },
  { value: "margin", label: "Margen, €" },
  { value: "tickets", label: "Tickets" },
];

/** What each one shows, and the figure that explains it beside the total. */
const WEEK: Record<WeekMeasure, { pick: (f: readonly DayFigures[]) => number | null; format: (n: number) => string; beside: { head: string; pick: (f: readonly DayFigures[]) => number | null; format: (n: number) => string } }> = {
  revenue: { pick: revenueOf, format: eur, beside: { head: "Margen, €", pick: marginOf, format: eur } },
  margin: { pick: marginOf, format: eur, beside: { head: "Margen, %", pick: marginPercentOf, format: int } },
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
  const rows = sales.days.slice(0, WEEK_DAYS).map((d): WeekRow => {
    const name = dayName(d.day);
    return {
      day: d.day,
      label: d.day === sales.today ? "Hoy" : name,
      short: d.day === sales.today ? "Hoy" : `${name.slice(0, 3)} ${Number(d.day.slice(8, 10))}`,
      closed: d.closed === null ? null : closedPhrase(d.closed),
      cells: d.shops.map((f) => figure(pick([f]), format)),
      total: figure(pick(d.shops), format),
      beside: figure(beside.pick(d.shops), beside.format),
    };
  });
  // A shop unknown all week is not in any total: the head says which ones are.
  const counted = sales.shops.filter((_, i) => rows.some((r) => r.cells[i] !== UNKNOWN && r.cells[i] !== NOTHING) || rows.every((r) => r.cells[i] !== UNKNOWN));
  return {
    totalHead: totalOf((counted.length === 0 ? sales.shops : counted).map((s) => s.name), sales.shops.length),
    besideHead: beside.head,
    rows,
    notes: [
      ...(rows.some((r) => r.closed === null && r.cells.includes(UNKNOWN)) ? [UNKNOWN_NOTE] : []),
      ...(by === "margin" ? leftOutNote(sales.days.slice(0, WEEK_DAYS).flatMap((d) => d.shops)) : []),
    ],
  };
}
