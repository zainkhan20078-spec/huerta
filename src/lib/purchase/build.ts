import { shopsObject } from "@/lib/admin/shop-words";
import { closesWeekly, isWeeklyClosure, type ShopClosingDays } from "@/lib/closing-days";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import { alertMagnitude, computeForecast, FIESTA_WINDOW_DAYS, pickFiesta, type CalendarEventRow, type ForecastInputRow } from "@/lib/forecast/advisor";
import { withClosingStock } from "@/lib/forecast/closing-stock";
import { CRATE_WORDS, formatCount, roundHalfUp } from "@/lib/money";
import type { Unit } from "@/lib/quantity";
import { shopDayState } from "@/lib/shop-day";
import type { Shop } from "@/lib/shops";
import { stockKnownAtStart, type ShopGaps } from "@/lib/stock-currency";
import { addDays, daysBetween, madridToday } from "@/lib/time";
import { countedDay, percentChange, type StripEvent } from "./counted-days";
import { stillSelling } from "./day";
import { reasonText, rowReason } from "./reasons";
import { outOfStockDays, type StockHistory } from "./stock-outs";
import { CALENDAR_DAYS_AFTER, type CalendarDay, type PurchaseRow, type PurchaseView } from "./types";

/**
 * The buying screen's view model. The recommendation is computeForecast(day, inputs), exactly as
 * the 04:30 message computes it; while the shops are still selling, with the stock there will be
 * at closing (withClosingStock). Everything added here only explains it. Pure.
 */

/** Days of history before the chosen day (the 7 averaged days, and whether a shop carries a product). */
export const HISTORY_DAYS = 14;
/** How far ahead the calendar is read, for the next open day. */
export const CALENDAR_SEARCH_DAYS = 14;

export type CalendarEntry = StripEvent;

export interface PurchaseInputs {
  day: string;
  now: Date;
  shops: readonly Shop[];
  forecast: { rows: readonly ForecastInputRow[]; events: readonly CalendarEventRow[] };
  /** The same for today, while it is still selling and the list is for a later day; otherwise null. */
  openToday: { rows: readonly ForecastInputRow[]; events: readonly CalendarEventRow[] } | null;
  history: StockHistory;
  /** stock_currency(today): where recorded stock is not current. */
  currency: {
    shops: Array<{ shop_id: number; gap_before: string | null; gap_on_day: boolean }>;
    since: Array<{ shop_id: number; product_id: string; day: string }>;
  };
  /** Calendar events of [day − HISTORY_DAYS, day + CALENDAR_SEARCH_DAYS]. */
  calendar: readonly CalendarEntry[];
  closingDays: ShopClosingDays[];
}

const UNIT: Unit = "g";

/** What a figure cannot see, in full. */
function warnings(stockByShop: ReadonlyArray<number | null>, shops: readonly Shop[], outDays: number, crates: number): string[] {
  const out: string[] = [];
  const unknown = shops.filter((_, i) => stockByShop[i] === null).map((s) => s.name);
  if (unknown.length > 0) out.push(`Stock desconocido en ${unknown.join(", ")}: la cuenta resta lo registrado y puede salir corta`);
  if (outDays > 0) out.push(`Sin stock ${outDays} de los últimos 7 días: la media se queda corta`);
  if (crates > 0) out.push(`${formatCount(crates, CRATE_WORDS)} sin publicar: no ${crates === 1 ? "cuenta" : "cuentan"} como stock`);
  stockByShop.forEach((grams, i) => {
    if (grams !== null && grams < 0) out.push(`Stock negativo en ${shops[i].name}: cuenta como 0`);
  });
  return out;
}

/** The first of these is said on the row: what can be put right comes first, and one day without stock is within the calculation's 10 %. */
function doubtOf(row: Omit<PurchaseRow, "doubt">, shops: readonly Shop[], stockUnknownIn: readonly string[]): string | null {
  const unknown = shops.filter((s, i) => row.stockByShop[i] === null && !stockUnknownIn.includes(s.name)).map((s) => s.name);
  const negative = shops.filter((_, i) => (row.stockByShop[i] ?? 0) < 0).map((s) => s.name);
  if (row.unpublishedCrates > 0) return `${formatCount(row.unpublishedCrates, CRATE_WORDS)} sin publicar`;
  if (unknown.length > 0) return `Sin datos del stock de ${shopsObject(unknown)}`;
  if (negative.length > 0) return `En negativo en ${shopsObject(negative)}`;
  return row.outOfStockDays > 1 ? `Agotado ${row.outOfStockDays} de 7 días` : null;
}

export function buildPurchase({ day, now, shops, forecast, openToday, history, currency, calendar, closingDays }: PurchaseInputs): PurchaseView {
  const today = madridToday(now);
  const soldToday = new Map<string, number>();
  for (const d of history.days) if (d.day === today) soldToday.set(d.product_id, (soldToday.get(d.product_id) ?? 0) + d.sold_grams);
  const result = computeForecast(day, withClosingStock(forecast.rows, openToday && { date: today, ...openToday, sold: soldToday }), forecast.events);
  /** The stock now, as the formula reads it: never less than nothing. */
  const stockNow = new Map(forecast.rows.map((r) => [r.product_id, Math.max(0, r.current_stock_grams)]));

  const closedDays = new Set(calendar.filter((e) => e.shops_closed).map((e) => e.event_date));
  const lastCounted = addDays(day, -1) < today ? addDays(day, -1) : today;
  const closedShop = (shopId: number, d: string) => closesWeekly(closingDays, shopId, d);
  const window = { from: addDays(day, -HISTORY_DAYS), countFrom: addDays(day, -7), countTo: lastCounted, closed: closedDays, closedShop };
  const outDays = outOfStockDays(history, window, UNIT);

  // Days of the average already over (today is still selling), and each shop's days without sales.
  const sold = new Set(history.days.filter((d) => d.sold_grams > 0).map((d) => `${d.shop_id}:${d.day}`));
  const averaged: string[] = [];
  for (let d = addDays(day, -7); d < day && d < today; d = addDays(d, 1)) averaged.push(d);
  const missingSales = shops.flatMap((shop) => {
    const states = averaged.map((d) => shopDayState({ tickets: sold.has(`${shop.id}:${d}`) ? 1 : 0, closed: closedDays.has(d) || closedShop(shop.id, d) }));
    const days = states.filter((s) => s === "missing").length;
    return days > 0 ? [{ shop: shop.name, days, of: states.filter((s) => s !== "closed").length }] : [];
  });

  const current = new Map(history.current.map((r) => [`${r.shop_id}:${r.product_id}`, r.grams]));
  const unpublished = new Map<string, number>();
  for (const u of history.unpublished) unpublished.set(u.product_id, (unpublished.get(u.product_id) ?? 0) + u.crates);

  const gaps = new Map<number, ShopGaps>(currency.shops.map((s) => [s.shop_id, { gapBefore: s.gap_before, gapOnDay: s.gap_on_day }]));
  const since = new Map(currency.since.map((r) => [`${r.shop_id}:${r.product_id}`, r.day]));

  // A fiesta of a whole category is said once, on the category: what it does to a product of its own is not.
  const fiestaOf = new Map(CATEGORY_BRACKETS.map((c) => [c as string, pickFiesta(day, forecast.events, { product_id: "", category_bracket: c })]));

  const figures = result.products.map((p): Omit<PurchaseRow, "doubt"> => {
    // Stock now: today never counts against a shop, days before it without sales do.
    const stockByShop = shops.map((s) => {
      const key = `${s.id}:${p.product_id}`;
      return stockKnownAtStart(since.get(key), gaps.get(s.id)) ? (current.get(key) ?? 0) : null;
    });
    const unknown = stockByShop.filter((g) => g === null).length;
    const holding = shops.filter((s) => since.has(`${s.id}:${p.product_id}`)).length;
    const crates = unpublished.get(p.product_id) ?? 0;
    const out = outDays.get(p.product_id) ?? 0;
    const stock = stockNow.get(p.product_id) ?? p.current_stock_grams;
    // "Quedan N cajas" would claim stock nobody can know of.
    const reasons = p.reasons.filter((r) => unknown === 0 || r.kind !== "stock").map((r) => reasonText(r, day, today, { atClosing: stock > p.current_stock_grams }));
    return {
      source: "sales",
      id: p.product_id,
      name: p.product_name,
      category: p.category_bracket,
      unit: UNIT,
      crates: p.recommended_crates,
      needed: p.recommended_grams,
      crateSize: p.crate_weight_grams,
      usualCrates: p.baseline_crates,
      usualSource: p.baseline_source,
      deltaCrates: p.delta_crates,
      stock,
      stillToSell: stock - p.current_stock_grams,
      stockByShop,
      knownStock: stockByShop.reduce<number>((acc, g) => acc + Math.max(0, g ?? 0), 0),
      stockShown: unknown === 0 ? "full" : unknown >= holding ? "unknown" : "partial",
      sold: p.grams_sold_7d,
      openDays: p.open_days_7d,
      average: p.avg_daily_grams_7d,
      weekdayFactor: p.day_of_week_factor,
      fiestaMultiplier: p.fiesta_multiplier,
      fiestaName: p.fiesta?.event_name ?? null,
      expected: p.expected_demand_grams,
      safetyBuffer: p.safety_buffer,
      // ceil(buffered − stock at closing) = needed, so this is the buffered demand whenever something is needed.
      buffered: p.recommended_grams > 0 ? p.recommended_grams + p.current_stock_grams : roundHalfUp(p.expected_demand_grams * p.safety_buffer, 0),
      reasons: reasons.length > 0 ? reasons : ["Media de los últimos 7 días"],
      warnings: warnings(stockByShop, shops, out, crates),
      outOfStockDays: out,
      unpublishedCrates: crates,
      alert: p.alert_level,
      bigChange: p.alert_reasons.includes("baseline_delta"),
      fiestaDate: p.fiesta?.event_date ?? null,
      reason: rowReason(p, { day, today, categoryFiesta: fiestaOf.get(p.category_bracket)?.event?.event_name ?? null, stockKnown: unknown === 0 }),
      magnitude: alertMagnitude(p),
    };
  });

  // A shop that gives only its daily total has no known stock of almost anything.
  const stockUnknownIn = shops
    .filter((s, i) => {
      const carried = figures.filter((r) => since.has(`${s.id}:${r.id}`));
      return carried.filter((r) => r.stockByShop[i] === null).length * 2 > carried.length;
    })
    .map((s) => s.name);
  const rows: PurchaseRow[] = figures.map((row) => ({ ...row, doubt: doubtOf(row, shops, stockUnknownIn) }));

  const calendarDays: CalendarDay[] = [];
  // From the day before (and never later than today, for the day chips) to 8 days after.
  const firstShown = addDays(day, -1) < today ? addDays(day, -1) : today;
  for (let d = firstShown; d <= addDays(day, CALENDAR_DAYS_AFTER); d = addDays(d, 1)) {
    const events = calendar.filter((e) => e.event_date === d);
    if (events.length === 0) continue;
    calendarDays.push({
      date: d,
      names: [...new Set(events.map((e) => e.event_name))],
      closed: events.some((e) => e.shops_closed),
      weekly: events.every((e) => isWeeklyClosure(e.affected_product_ids)),
    });
  }

  let nextOpenDay: string | null = null;
  for (let i = 1; i <= CALENDAR_SEARCH_DAYS && nextOpenDay === null; i += 1) {
    if (!closedDays.has(addDays(day, i))) nextOpenDay = addDays(day, i);
  }

  const lastCountedDay = addDays(result.closed ? (nextOpenDay ?? day) : day, FIESTA_WINDOW_DAYS);
  const countedDays = Array.from({ length: Math.max(0, daysBetween(day, lastCountedDay)) + 1 }, (_, i) =>
    countedDay(
      addDays(day, i),
      calendar,
      shops.filter((s) => closedShop(s.id, addDays(day, i))).map((s) => s.name),
    ),
  );
  const closedLately = averaged.concat(day > today ? [today] : []).flatMap((d) => {
    const closure = calendar.find((e) => e.event_date === d && e.shops_closed && !isWeeklyClosure(e.affected_product_ids));
    return closure ? [{ date: d, name: closure.event_name }] : [];
  });

  return {
    day,
    today,
    asOf: now.toISOString(),
    countedDays,
    categoryFiestas: result.closed
      ? []
      : [...fiestaOf].flatMap(([category, { event, hundredths }]) => (event ? [{ category, name: event.event_name, date: event.event_date, effect: percentChange(hundredths / 100) }] : [])),
    closedLately,
    stillSelling: stillSelling(now),
    shops: shops.map((s) => ({ id: s.id, name: s.name })),
    closed: result.closed?.event_name ?? null,
    nextOpenDay,
    calendar: calendarDays,
    stockUnknownIn,
    missingSales,
    closingDays,
    closedThatDay: result.closed ? [] : shops.filter((s) => closedShop(s.id, day)).map((s) => s.name),
    adjusted: closingDays.some((s) => (s.weekdays?.length ?? 0) > 0),
    rows,
    skipped: result.skipped,
  };
}
