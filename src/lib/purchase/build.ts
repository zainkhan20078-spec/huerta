import { closesWeekly, isWeeklyClosure, type ShopClosingDays } from "@/lib/closing-days";
import { alertMagnitude, computeForecast, type CalendarEventRow, type ForecastInputRow } from "@/lib/forecast/advisor";
import { CRATE_WORDS, formatCount, roundHalfUp } from "@/lib/money";
import type { Unit } from "@/lib/quantity";
import { shopDayState } from "@/lib/shop-day";
import type { Shop } from "@/lib/shops";
import { stockKnownAtStart, type ShopGaps } from "@/lib/stock-currency";
import { addDays, formatTimeMadrid, madridToday } from "@/lib/time";
import { reasonText } from "./reasons";
import { outOfStockDays, type StockHistory } from "./stock-outs";
import { CALENDAR_DAYS_AFTER, REPORT_TIME, type CalendarDay, type PurchaseRow, type PurchaseView } from "./types";

/**
 * The buying screen's view model. The recommendation is computeForecast(day, inputs),
 * exactly as the 04:30 message computes it; everything added here only explains it. Pure.
 */

/** Days of history before the chosen day (the 7 averaged days, and whether a shop carries a product). */
export const HISTORY_DAYS = 14;
/** How far ahead the calendar is read, for the next open day. */
export const CALENDAR_SEARCH_DAYS = 14;

export interface CalendarEntry {
  event_date: string;
  event_name: string;
  shops_closed: boolean;
  affected_product_ids: readonly string[];
}

export interface PurchaseInputs {
  day: string;
  now: Date;
  shops: readonly Shop[];
  forecast: { rows: readonly ForecastInputRow[]; events: readonly CalendarEventRow[] };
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

function warnings(stockByShop: ReadonlyArray<number | null>, shops: readonly Shop[], outDays: number, crates: number): string[] {
  const out: string[] = [];
  const unknown = shops.filter((_, i) => stockByShop[i] === null).map((s) => s.name);
  if (unknown.length > 0) out.push(`Stock desconocido en ${unknown.join(", ")}: la cuenta resta lo registrado y puede salir corta`);
  if (outDays > 0) out.push(`Sin stock ${outDays} de los últimos 7 días: la media se queda corta`);
  if (crates > 0) out.push(`${formatCount(crates, CRATE_WORDS)} sin publicar: no cuentan como stock`);
  stockByShop.forEach((grams, i) => {
    if (grams !== null && grams < 0) out.push(`Stock negativo en ${shops[i].name}: cuenta como 0`);
  });
  return out;
}

export function buildPurchase({ day, now, shops, forecast, history, currency, calendar, closingDays }: PurchaseInputs): PurchaseView {
  const today = madridToday(now);
  const result = computeForecast(day, forecast.rows, forecast.events);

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

  const rows: PurchaseRow[] = result.products.map((p) => {
    // Stock now: today never counts against a shop, days before it without sales do.
    const stockByShop = shops.map((s) => {
      const key = `${s.id}:${p.product_id}`;
      return stockKnownAtStart(since.get(key), gaps.get(s.id)) ? (current.get(key) ?? 0) : null;
    });
    const unknown = stockByShop.filter((g) => g === null).length;
    const holding = shops.filter((s) => since.has(`${s.id}:${p.product_id}`)).length;
    const crates = unpublished.get(p.product_id) ?? 0;
    const out = outDays.get(p.product_id) ?? 0;
    // "Quedan N cajas" would claim stock nobody can know of.
    const reasons = p.reasons.filter((r) => unknown === 0 || r.kind !== "stock").map((r) => reasonText(r, day, today));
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
      stock: p.current_stock_grams,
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
      // ceil(buffered − stock) = needed, so this is the buffered demand whenever something is needed.
      buffered: p.recommended_grams > 0 ? p.recommended_grams + p.current_stock_grams : roundHalfUp(p.expected_demand_grams * p.safety_buffer, 0),
      reasons: reasons.length > 0 ? reasons : ["Media de los últimos 7 días"],
      warnings: warnings(stockByShop, shops, out, crates),
      outOfStockDays: out,
      unpublishedCrates: crates,
      alert: p.alert_level,
      magnitude: alertMagnitude(p),
    };
  });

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

  return {
    day,
    today,
    stillSelling: formatTimeMadrid(now) < REPORT_TIME,
    shops: shops.map((s) => ({ id: s.id, name: s.name })),
    closed: result.closed?.event_name ?? null,
    nextOpenDay,
    calendar: calendarDays,
    missingSales,
    closingDays,
    closedThatDay: result.closed ? [] : shops.filter((s) => closedShop(s.id, day)).map((s) => s.name),
    adjusted: closingDays.some((s) => (s.weekdays?.length ?? 0) > 0),
    rows,
    skipped: result.skipped,
  };
}
