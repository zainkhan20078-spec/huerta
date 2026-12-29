import { shopsObject } from "@/lib/admin/shop-words";
import { eventLabel } from "@/lib/calendar-names";
import { closesWeekly, isWeeklyClosure } from "@/lib/closing-days";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import { adviceFor, gapsOf, type AdviceInputs } from "@/lib/forecast/advice";
import type { ProductUse } from "@/lib/forecast/use";
import { alertMagnitude, FIESTA_WINDOW_DAYS, pickFiesta } from "@/lib/forecast/advisor";
import type { ShopFacts } from "@/lib/forecast/shop-facts";
import { daysUpTo, stillSelling } from "@/lib/forecast/whole-days";
import { CRATE_WORDS, formatCount, roundHalfUp } from "@/lib/money";
import type { Unit } from "@/lib/quantity";
import type { Shop } from "@/lib/shops";
import { addDays, daysBetween, madridToday, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
import { countedDay, percentChange } from "./counted-days";
import { onDay, reasonText, rowReason } from "./reasons";
import { outOfStockDays, type StockHistory } from "./stock-outs";
import { CALENDAR_DAYS_AFTER, type CalendarDay, type PurchaseRow, type PurchaseView, type RowEstimate } from "./types";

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

/** What a row rests on beyond sales and the record; undefined when it is nothing but those. */
function estimateOf(usualPart: number, use: ProductUse | undefined, usualShops: readonly string[], shops: readonly Shop[], counted: RowEstimate["counted"]): RowEstimate | undefined {
  const name = (id: number) => shops.find((s) => s.id === id)?.name ?? "";
  const counts = (use?.uses ?? []).map(({ shopId, grams, days, estimate: e }) => ({
    shopId,
    shop: name(shopId),
    grams,
    days,
    first: { id: e.first_count_id, at: e.first_at, grams: e.first_quantity },
    last: { id: e.last_count_id, at: e.last_at, grams: e.last_quantity },
    received: e.received,
    transfers: e.transfers,
    waste: e.waste,
  }));
  const stock = (use?.stock ?? []).map((s) => ({ ...s, shop: name(s.shopId) }));
  if (usualPart === 0 && counts.length === 0 && stock.length === 0 && counted.length === 0) return undefined;
  return { estimated: usualPart > 0 || counts.length > 0, counts, usualShops: usualPart > 0 ? [...usualShops] : [], stock, counted };
}

/** "Tienda 3, según lo contado en 9 días" */
export const countedBasis = (e: RowEstimate) => e.counts.map((c) => `${c.shop}, según lo contado en ${c.days} ${c.days === 1 ? "día" : "días"}`).join("; ");

/**
 * The products that came on sale inside the days averaged: the day each first shows in any shop, where no shop had it
 * when the history begins and some shop sold on an earlier day of the week, which its average counts as a day without it.
 */
function newOnSale(history: StockHistory, week: { from: string; to: string }): Map<string, string> {
  const held = new Set(history.opening.filter((o) => o.grams > 0).map((o) => o.product_id));
  const first = new Map<string, string>();
  for (const d of history.days) {
    // A count alone brings nothing in.
    if (d.sold_grams <= 0 && d.net_grams - (d.count_grams ?? 0) <= 0) continue;
    if (d.day < (first.get(d.product_id) ?? "9999")) first.set(d.product_id, d.day);
  }
  const earlier = history.days.filter((d) => d.sold_grams > 0 && d.day >= week.from).reduce((min, d) => (d.day < min ? d.day : min), "9999");
  return new Map([...first].filter(([id, day]) => !held.has(id) && day > earlier && day <= week.to));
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

  // A product that has just come on sale was not sold out on the days before it was there.
  const since = newOnSale(history, week);
  for (const [product, first] of since) {
    const own = outOfStockDays(history, { from: history.days.reduce((acc, d) => (d.day < acc ? d.day : acc), week.from), countFrom: first, countTo: week.to, closed: closedDays, closedShop: noStock, restartedOn }, UNIT);
    outDays.set(product, own.get(product) ?? 0);
  }

  const unpublished = new Map<string, number>();
  for (const u of history.unpublished) unpublished.set(u.product_id, (unpublished.get(u.product_id) ?? 0) + u.crates);
  const carriedBy = new Map<string, Set<number>>();
  for (const s of currency.since) carriedBy.set(s.product_id, (carriedBy.get(s.product_id) ?? new Set()).add(s.shop_id));

  // A fiesta of a whole category is said once, on the category: what it does to a product of its own is not.
  const fiestaOf = new Map(CATEGORY_BRACKETS.map((c) => [c as string, pickFiesta(day, nothingKnown ? [] : calendar, { product_id: "", category_bracket: c })]));

  const open = advice.shops.filter((s) => s.opensThen);
  const lastCounts = new Map((inputs.buying?.shops ?? []).map((r) => [`${r.shop_id}:${r.product_id}`, r]));
  const figures = result.products.map((p): Omit<PurchaseRow, "doubt"> => {
    const use = advice.uses.get(p.product_id);
    const byCounts = new Set(use?.uses.map((u) => u.shopId));
    const counted = new Map(use?.stock.map((s) => [s.shopId, s.grams]));
    // A count stands in where nobody else knows, and is what was taken off.
    const stockByShop = shops.map((s) => (byCounts.has(s.id) ? (counted.get(s.id) ?? null) : (facts.get(s.id)?.stockOf(p.product_id) ?? counted.get(s.id) ?? null)));
    const seen = shops.flatMap((s, i) => {
      const row = lastCounts.get(`${s.id}:${p.product_id}`);
      return stockByShop[i] === null && row?.counted != null && row.counted_at !== null ? [{ shopId: s.id, grams: row.counted, countedAt: row.counted_at }] : [];
    });
    const estimate = estimateOf(p.usual_part_grams, use, onUsual.filter((s) => !byCounts.has(s.id)).map((s) => s.name), shops, seen);
    const unknown = stockByShop.filter((g) => g === null).length;
    const holding = carriedBy.get(p.product_id)?.size ?? 0;
    const crates = unpublished.get(p.product_id) ?? 0;
    const out = outDays.get(p.product_id) ?? 0;
    const toSell = advice.stillToSell.get(p.product_id) ?? 0;
    // "Quedan N cajas" would claim stock nobody can know of.
    const reasons = p.reasons.filter((r) => unknown === 0 || r.kind !== "stock").map((r) => reasonText(r, day, today, { atClosing: toSell > 0 }));
    const worked = p.recommended_grams - p.usual_part_grams;
    return {
      source: !estimate || estimate.counts.length === 0 ? "sales" : p.grams_sold_7d > 0 ? "mixed" : "counts",
      ...(estimate && { estimate }),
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
      reasons: reasons.length > 0 ? reasons : [nothingKnown ? "Pedido habitual" : byCounts.size > 0 ? "Según lo contado" : "Media de los últimos 7 días"],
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
  const rows: PurchaseRow[] = figures.map((row) => {
    const use = advice.uses.get(row.id);
    const review = named(open.filter((s) => use?.review.includes(s.id)));
    // What is written down wrong can be put right: it comes before every other doubt.
    if (review.length > 0) return { ...row, doubt: `Revisa las descargas de ${shopsObject(review)}`, doubtAmber: true };
    const leftOut = row.usualCrates === null ? named(onUsual.filter((s) => carriedBy.get(row.id)?.has(s.id) && !use?.uses.some((u) => u.shopId === s.id))) : [];
    const doubt = doubtOf(row, shops, stockUnknownIn, leftOut);
    if (doubt !== null) return { ...row, doubt };
    const gone = named(advice.shops.filter((s) => use?.soldOut.includes(s.id)));
    if (gone.length > 0) return { ...row, doubt: use!.soldOutEverywhere ? "Se acabó" : `Se acabó en ${shopsObject(gone)}` };
    // The usual order is added as it is: a fiesta that would raise it is in no figure. A whole category's is said on the
    // category, and with no sales at all it is said once, at the top.
    const fiesta = !nothingKnown && row.usualPart > 0 ? pickFiesta(day, calendar, { product_id: row.id, category_bracket: row.category }) : null;
    if (fiesta?.event && fiesta.hundredths > 100 && fiesta.event.event_name !== fiestaOf.get(row.category)?.event?.event_name) return { ...row, doubt: `${eventLabel(fiesta.event.event_name)} ${onDay(fiesta.event.event_date, today)}: lo de siempre no la cuenta` };
    const newSince = row.sold > 0 ? since.get(row.id) : undefined;
    if (newSince !== undefined) return { ...row, doubt: `En venta desde el ${WEEKDAY_NAMES_ES[weekdayOf(newSince)]}: la media aún es baja` };
    return { ...row, doubt: row.estimate && row.estimate.counts.length > 0 ? countedBasis(row.estimate) : null };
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
      : [...fiestaOf].flatMap(([category, { event, hundredths }]) => {
          if (!event) return [];
          const unseen = !nothingKnown && hundredths > 100 && rows.some((r) => r.category === category && r.usualPart > 0);
          return [{ category, name: event.event_name, date: event.event_date, effect: `${percentChange(hundredths / 100)}${unseen ? " (lo de siempre no la cuenta)" : ""}` }];
        }),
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
