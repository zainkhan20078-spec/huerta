import type { BuyingInputs } from "@/lib/buying";
import { eventParts } from "@/lib/calendar-names";
import { isWeeklyClosure, noShopOpens, type ShopClosingDays } from "@/lib/closing-days";
import type { StockCurrency } from "@/lib/day-close/build";
import type { StockHistory } from "@/lib/purchase/stock-outs";
import type { Shop } from "@/lib/shops";
import { daysBetween, madridToday } from "@/lib/time";
import { computeForecast, FIESTA_WINDOW_DAYS, type CalendarEventRow, type ForecastInputRow, type ForecastProductRow, type ForecastResult } from "./advisor";
import { stillToSell } from "./closing-stock";
import type { ForecastGaps } from "./messages";
import { shopFacts, type ShopFacts } from "./shop-facts";
import type { Usual } from "./usual";
import { shopUses, type ProductUse } from "./use";
import { AVERAGED_DAYS, daysUpTo, lastWholeDay } from "./whole-days";

/**
 * The buying advice, worked out in one place for whoever shows it: the 04:30 message and the
 * buying screen ask here with the same reads (readAdvice, ./data.ts), so for the same moment they
 * always say the same number. It puts together what is known of each shop, and computeForecast
 * does the arithmetic. Pure.
 */

export interface AdviceInputs {
  /** The day bought for, and the moment the advice is given. */
  day: string;
  now: Date;
  shops: readonly Shop[];
  /** Every product on sale, with its usual orders of `day`'s weekday. */
  products: readonly ForecastProductRow[];
  /** Holidays, fiestas and the days every shop rests, from two weeks before today on. */
  calendar: readonly CalendarEventRow[];
  /** stock_history() of the two weeks before today and of today. */
  history: StockHistory;
  /** stock_currency(today): where recorded stock is not current. */
  currency: StockCurrency;
  closingDays: readonly ShopClosingDays[];
  /** Days the owner said a shop did not open. */
  notOpened: ReadonlyArray<{ shop_id: number; day: string }>;
  /** The shops whose till is off now, and the days one was switched halfway, however long ago. */
  tillsOff: readonly number[];
  partDays: ReadonlyArray<{ shop_id: number; day: string }>;
  /** The days with a scale's total and no products: tickets of such a day are not all that was sold. Left out: none. */
  totalDays?: ReadonlyArray<{ shop_id: number; day: string }>;
  /** While "buy_order" is on: his order and what it rests on, read with the advice, and the usual orders worked out from it. */
  buying?: BuyingInputs;
  usual?: ReadonlyMap<string, Usual>;
}

export interface Advice {
  result: ForecastResult;
  /** The 7 whole days averaged, first and last. */
  week: { from: string; to: string };
  shops: ShopFacts[];
  /** The shops that open that day: worked out from their sales, and those that get their part of the usual order. */
  counted: ShopFacts[];
  onUsual: ShopFacts[];
  /** No shop that opens has sales per product: the whole advice is the usual order. */
  nothingKnown: boolean;
  /** Grams still expected to sell today of the stock that counts, per product; empty once closed. */
  stillToSell: ReadonlyMap<string, number>;
  /** The fiestas ahead that would change the demand, each once. The usual order knows of none. */
  fiestas: Array<{ name: string; daysUntil: number }>;
  /** Per product, what the shelf counts say; empty where nothing was read. */
  uses: ReadonlyMap<string, ProductUse>;
}

/** What the message and the screen have to say of the shops whose sales or stock nobody knows. */
export function gapsOf({ shops, counted, onUsual, nothingKnown, fiestas, uses, result }: Advice): ForecastGaps {
  const stocked = counted.filter((s) => s.stockKnown);
  const shown = new Set(result.products.map((p) => p.product_id));
  // Of each shop without sales per product, how many products of the list rest on its counts.
  const byCounts = onUsual.flatMap((s) => {
    const products = [...uses].filter(([id, u]) => shown.has(id) && u.uses.some((x) => x.shopId === s.id)).length;
    return products > 0 ? [{ shop: s.name, products }] : [];
  });
  return {
    ...(byCounts.length > 0 && { byCounts, noSales: counted.length === 0 }),
    onUsual: onUsual.map((s) => s.name),
    nothingKnown,
    stockUnknown: counted.filter((s) => !s.stockKnown).map((s) => s.name),
    stockOf: stocked.length + byCounts.length === shops.length ? null : [...stocked.map((s) => s.name), ...byCounts.map((c) => c.shop)],
    fiestas: nothingKnown ? fiestas : [],
  };
}

/** The sales of several shops over the same number of days, to the gram: shops may have opened different ones. */
function together(shops: readonly ShopFacts[], product: string, days: number): number {
  const of = (s: ShopFacts) => s.soldBefore.get(product) ?? 0;
  if (shops.every((s) => s.soldDays === days)) return shops.reduce((acc, s) => acc + of(s), 0);
  // 420 can be divided by every count of days up to 7, so only the last step rounds.
  return Math.floor((2 * days * shops.reduce((acc, s) => acc + of(s) * (420 / s.soldDays), 0) + 420) / 840);
}

/** How much of a product's usual order is for `some` of `all` the shops: by what each received, or in equal parts when that is not written down. */
function usualPart(some: readonly ShopFacts[], all: readonly ShopFacts[], product: string): { part: number; of: number } {
  const received = (shops: readonly ShopFacts[]) => shops.reduce((acc, s) => acc + Math.max(0, s.received.get(product) ?? 0), 0);
  const of = received(all);
  return some.length === all.length || of === 0 || !all.every((s) => s.receives) ? { part: some.length, of: all.length } : { part: received(some), of };
}

export function adviceFor(inputs: AdviceInputs): Advice {
  const { day, now, products, calendar } = inputs;
  const today = madridToday(now);
  const shops = shopFacts(inputs);
  const open = shops.filter((s) => s.opensThen);
  const counted = open.filter((s) => s.salesKnown);
  const onUsual = open.filter((s) => !s.salesKnown);
  const days = Math.max(1, ...counted.map((s) => s.soldDays));

  const toSell = new Map<string, number>();
  if (day > today) {
    for (const shop of counted) {
      for (const [product, grams] of stillToSell(products, { date: today, events: calendar }, shop)) {
        const gone = Math.min(Math.max(0, shop.stockOf(product) ?? 0), grams);
        if (gone > 0) toSell.set(product, (toSell.get(product) ?? 0) + gone);
      }
    }
  }

  // A shop's usual day off closes the day itself, but asks nobody to buy ahead for it.
  const events = calendar.filter((e) => e.event_date === day || !isWeeklyClosure(e.affected_product_ids));
  const uses: ReadonlyMap<string, ProductUse> = inputs.buying ? shopUses(inputs.buying, { day, shops, products, events: calendar.filter((e) => !isWeeklyClosure(e.affected_product_ids)) }) : new Map();

  const rows = products.map((p): ForecastInputRow => {
    const use = uses.get(p.product_id);
    const fromCount = (s: ShopFacts) => use?.stock.find((x) => x.shopId === s.id)?.grams ?? null;
    // Shop by shop: its sales, else its counts, else its part of the usual order (decision 10).
    const byCounts = onUsual.filter((s) => use?.uses.some((u) => u.shopId === s.id));
    const usual = onUsual.filter((s) => !byCounts.includes(s));
    // Below zero in one shop hides nothing another has, and what nobody can know is not taken off.
    const stock = [...counted, ...byCounts].reduce((acc, s) => acc + Math.max(0, (s.salesKnown ? s.stockOf(p.product_id) : null) ?? fromCount(s) ?? 0), 0);
    return {
      ...p,
      grams_sold_7d: together(counted, p.product_id, days),
      open_days_7d: days,
      current_stock_grams: stock - (toSell.get(p.product_id) ?? 0),
      ...(byCounts.length > 0 && { used: use!.uses.filter((u) => byCounts.some((s) => s.id === u.shopId)) }),
      ...(usual.length > 0 && { usual_part: usualPart(usual, open, p.product_id) }),
    };
  });
  const last = lastWholeDay(day, now);
  if (open.length === 0 && !events.some((e) => e.event_date === day && e.shops_closed)) events.push(noShopOpens(day));
  const fiestas = new Map<string, number>();
  for (const e of events) {
    const ahead = daysBetween(day, e.event_date);
    if (e.shops_closed || e.demand_multiplier === 1 || ahead < 0 || ahead > FIESTA_WINDOW_DAYS) continue;
    const { event } = eventParts(e.event_name);
    fiestas.set(event, Math.min(ahead, fiestas.get(event) ?? ahead));
  }
  return {
    result: computeForecast(day, rows, events),
    week: { from: daysUpTo(last, AVERAGED_DAYS)[0], to: last },
    shops,
    counted,
    onUsual,
    nothingKnown: counted.length === 0 && onUsual.length > 0 && ![...uses.values()].some((u) => u.uses.length > 0),
    uses,
    stillToSell: toSell,
    fiestas: [...fiestas].map(([name, daysUntil]) => ({ name, daysUntil })),
  };
}
