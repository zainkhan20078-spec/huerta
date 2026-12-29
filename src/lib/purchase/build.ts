import { shopsObject } from "@/lib/admin/shop-words";
import { closesWeekly, isWeeklyClosure } from "@/lib/closing-days";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import { adviceFor, gapsOf, type AdviceInputs } from "@/lib/forecast/advice";
import { alertMagnitude, FIESTA_WINDOW_DAYS, pickFiesta } from "@/lib/forecast/advisor";
import type { ShopFacts } from "@/lib/forecast/shop-facts";
import { daysUpTo, stillSelling } from "@/lib/forecast/whole-days";
import { CRATE_WORDS, formatCount, roundHalfUp } from "@/lib/money";
import type { Unit } from "@/lib/quantity";
import type { Shop } from "@/lib/shops";
import { addDays, daysBetween, madridToday } from "@/lib/time";
import { countedDay, percentChange } from "./counted-days";
import { reasonText, rowReason } from "./reasons";
import { outOfStockDays } from "./stock-outs";
import { CALENDAR_DAYS_AFTER, type CalendarDay, type PurchaseRow, type PurchaseView } from "./types";

/**
 * The buying screen's view model. The figures are the advice of the 04:30 message (adviceFor);
 * everything added here only explains them. Pure.
 */

/** How far ahead the next open day is looked for. */
const SEARCH_DAYS = 14;

const UNIT: Unit = "g";

/** What a figure cannot see, in full. */
function warnings(stockByShop: ReadonlyArray<number | null>, shops: readonly Shop[], outDays: number, crates: number): string[] {
  const out: string[] = [];
  const unknown = shops.filter((_, i) => stockByShop[i] === null).map((s) => s.name);
  if (unknown.length > 0) out.push(`Stock desconocido en ${unknown.join(", ")}: no se resta y puede sobrar`);
  if (outDays > 0) out.push(`Sin stock ${outDays} de los últimos 7 días: la media se queda corta`);
  if (crates > 0) out.push(`${formatCount(crates, CRATE_WORDS)} sin publicar: no ${crates === 1 ? "cuenta" : "cuentan"} como stock`);
  stockByShop.forEach((grams, i) => {
    if (grams !== null && grams < 0) out.push(`Stock negativo en ${shops[i].name}: cuenta como 0`);
  });
  return out;
}

/** The first of these is said on the row: what can be put right comes first, and one day without stock is within the calculation's 10 %. `leftOut`: shops that carry it, with neither sales of their own nor a usual order to stand in. */
function doubtOf(row: Omit<PurchaseRow, "doubt">, shops: readonly Shop[], stockUnknownIn: readonly string[], leftOut: readonly string[]): string | null {
  const unknown = shops.filter((s, i) => row.stockByShop[i] === null && !stockUnknownIn.includes(s.name)).map((s) => s.name);
  const negative = shops.filter((_, i) => (row.stockByShop[i] ?? 0) < 0).map((s) => s.name);
  if (row.unpublishedCrates > 0) return `${formatCount(row.unpublishedCrates, CRATE_WORDS)} sin publicar`;
  if (leftOut.length > 0) return `Sin contar ${shopsObject(leftOut)}`;
  if (unknown.length > 0) return `Sin datos del stock de ${shopsObject(unknown)}`;
  if (negative.length > 0) return `En negativo en ${shopsObject(negative)}`;
  return row.outOfStockDays > 1 ? `Agotado ${row.outOfStockDays} de 7 días` : null;
}

export function buildPurchase(inputs: AdviceInputs): PurchaseView {
  const { day, now, shops, history, currency, calendar, closingDays } = inputs;
  const today = madridToday(now);
  const advice = adviceFor(inputs);
  const { result, week, counted, onUsual, nothingKnown } = advice;
  const gaps = gapsOf(advice);
  const facts = new Map<number, ShopFacts>(advice.shops.map((s) => [s.id, s]));
  const named = (some: readonly ShopFacts[]) => some.map((s) => s.name);

  const closedDays = new Set(calendar.filter((e) => e.shops_closed).map((e) => e.event_date));
  const closedShop = (shopId: number, d: string) => closesWeekly(closingDays, shopId, d);
  const averaged = daysUpTo(week.to, daysBetween(week.from, week.to) + 1);
  // Where nobody knows the stock, nobody knows when it ran out.
  const noStock = (shopId: number, d: string) => closedShop(shopId, d) || !facts.get(shopId)?.stockKnown;
  const restartedOn = (shopId: number) => currency.shops.find((s) => s.shop_id === shopId)?.restart_day ?? null;
  const outDays = outOfStockDays(history, { from: history.days.reduce((acc, d) => (d.day < acc ? d.day : acc), week.from), countFrom: week.from, countTo: week.to, closed: closedDays, closedShop: noStock, restartedOn }, UNIT);

  const unpublished = new Map<string, number>();
  for (const u of history.unpublished) unpublished.set(u.product_id, (unpublished.get(u.product_id) ?? 0) + u.crates);
  const carriedBy = new Map<string, Set<number>>();
  for (const s of currency.since) carriedBy.set(s.product_id, (carriedBy.get(s.product_id) ?? new Set()).add(s.shop_id));

  // A fiesta of a whole category is said once, on the category: what it does to a product of its own is not.
  const fiestaOf = new Map(CATEGORY_BRACKETS.map((c) => [c as string, pickFiesta(day, nothingKnown ? [] : calendar, { product_id: "", category_bracket: c })]));

  const figures = result.products.map((p): Omit<PurchaseRow, "doubt"> => {
    const stockByShop = shops.map((s) => facts.get(s.id)?.stockOf(p.product_id) ?? null);
    const unknown = stockByShop.filter((g) => g === null).length;
    const holding = carriedBy.get(p.product_id)?.size ?? 0;
    const crates = unpublished.get(p.product_id) ?? 0;
    const out = outDays.get(p.product_id) ?? 0;
    const toSell = advice.stillToSell.get(p.product_id) ?? 0;
    // "Quedan N cajas" would claim stock nobody can know of.
    const reasons = p.reasons.filter((r) => unknown === 0 || r.kind !== "stock").map((r) => reasonText(r, day, today, { atClosing: toSell > 0 }));
    const worked = p.recommended_grams - p.usual_part_grams;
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
      usualPart: p.usual_part_grams,
      stock: p.current_stock_grams + toSell,
      stillToSell: toSell,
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
      // ceil(buffered − stock at closing) is what the shops counted need, so this is their buffered demand whenever they need something.
      buffered: worked > 0 ? worked + p.current_stock_grams : roundHalfUp(p.expected_demand_grams * p.safety_buffer, 0),
      reasons: reasons.length > 0 ? reasons : [nothingKnown ? "Pedido habitual" : "Media de los últimos 7 días"],
      warnings: warnings(stockByShop, shops, out, crates),
      outOfStockDays: out,
      unpublishedCrates: crates,
      alert: p.alert_level,
      bigChange: p.alert_reasons.includes("baseline_delta"),
      fiestaDate: p.fiesta?.event_date ?? null,
      reason: rowReason(p, { day, today, categoryFiesta: fiestaOf.get(p.category_bracket)?.event?.event_name ?? null, stockKnown: unknown === 0, nothingKnown }),
      magnitude: alertMagnitude(p),
    };
  });

  // A shop that gives only its daily total has no known stock of almost anything: that is said once.
  const stockUnknownIn = named(advice.shops.filter((s) => !s.stockKnown));
  const rows: PurchaseRow[] = figures.map((row) => ({
    ...row,
    doubt: doubtOf(row, shops, stockUnknownIn, row.usualCrates === null ? named(onUsual.filter((s) => carriedBy.get(row.id)?.has(s.id))) : []),
  }));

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
  for (let i = 1; i <= SEARCH_DAYS && nextOpenDay === null; i += 1) {
    if (!closedDays.has(addDays(day, i))) nextOpenDay = addDays(day, i);
  }

  const lastCountedDay = addDays(result.closed ? (nextOpenDay ?? day) : day, FIESTA_WINDOW_DAYS);
  const countedDays = Array.from({ length: Math.max(0, daysBetween(day, lastCountedDay)) + 1 }, (_, i) =>
    countedDay(
      addDays(day, i),
      calendar,
      shops.filter((s) => closedShop(s.id, addDays(day, i))).map((s) => s.name),
      i === 0,
    ),
  );
  // A holiday on which a shop sold is one of the days averaged.
  const closedLately = averaged.flatMap((d) => {
    if (counted.some((s) => s.soldOn.has(d))) return [];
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
    week,
    counted: named(counted),
    gaps,
    stockUnknownIn,
    stockFixable: counted.some((s) => !s.stockKnown && s.tillOn),
    missingSales: counted.flatMap((s) => (s.soldDays < s.openDays ? [{ shop: s.name, days: s.openDays - s.soldDays, of: s.openDays }] : [])),
    closingDays: [...closingDays],
    closedThatDay: result.closed ? [] : named(advice.shops.filter((s) => !s.opensThen)),
    adjusted: counted.some((s) => s.soldDays !== counted[0].soldDays),
    rows,
    skipped: result.skipped,
  };
}
