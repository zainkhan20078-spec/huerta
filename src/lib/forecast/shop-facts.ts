import { closesWeekly, isWeeklyClosure } from "@/lib/closing-days";
import { stockKnownAtStart, stockKnownNow, withGapDays } from "@/lib/stock-currency";
import { addDays, madridToday } from "@/lib/time";
import type { AdviceInputs } from "./advice";
import { AVERAGED_DAYS, daysUpTo, lastWholeDay, stillSelling } from "./whole-days";

/**
 * What is known of each shop for an order. A shop whose sales per product nobody wrote down (its
 * till is off, or was for part of a day) is not a shop that sold nothing, and its recorded stock
 * is not what it has (rule R2): neither may enter the sum.
 */

/** With all its opening days, or at least these many of the 7, a shop has an average of its own. */
const ENOUGH_DAYS = 4;
/** What a shop received in these many days says how much of the usual order is for it. */
const RECEIVED_DAYS = 14;

export interface ShopFacts {
  id: number;
  name: string;
  /** Whether it opens on a day. */
  opensOn: (day: string) => boolean;
  /** It opens on the day bought for: only then does anything of it count. */
  opensThen: boolean;
  tillOn: boolean;
  /** Today it sells, or will once it opens: what it has now is not what will be left tonight. */
  selling: boolean;
  /** Of the last 7 whole days, how many it opened, and those on which every sale has its product. */
  openDays: number;
  soldOn: ReadonlySet<string>;
  soldDays: number;
  /** Those are enough for an average. Otherwise its part of the usual order stands in. */
  salesKnown: boolean;
  /** Grams per product: sold on those days, sold so far today, received in 14 days. */
  soldBefore: ReadonlyMap<string, number>;
  soldToday: ReadonlyMap<string, number>;
  received: ReadonlyMap<string, number>;
  /** Its deliveries are written down: otherwise what it received says nothing of its part. */
  receives: boolean;
  /** What it has of a product: may be negative; null when nobody can know. */
  stockOf: (product: string) => number | null;
  /** The stock of most of what it carries is known: otherwise that is said once, of the shop. */
  stockKnown: boolean;
}

/** Adds up what `of` says, per product. */
function perProduct<T extends { product_id: string }>(rows: readonly T[], of: (row: T) => number): Map<string, number> {
  const grams = new Map<string, number>();
  for (const row of rows) grams.set(row.product_id, (grams.get(row.product_id) ?? 0) + of(row));
  return grams;
}

export function shopFacts({ day, now, shops, history, calendar, closingDays, notOpened, currency, tillsOff, partDays, totalDays = [] }: AdviceInputs): ShopFacts[] {
  const today = madridToday(now);
  const last = lastWholeDay(day, now);
  const week = daysUpTo(last, AVERAGED_DAYS);
  const receivedFrom = addDays(last, 1 - RECEIVED_DAYS);
  const holidays = new Set(calendar.filter((e) => e.shops_closed && !isWeeklyClosure(e.affected_product_ids)).map((e) => e.event_date));
  return shops.map(({ id, name }) => {
    const days = history.days.filter((d) => d.shop_id === id);
    const traded = new Set(days.filter((d) => d.sold_grams > 0).map((d) => d.day));
    const daysOf = (marked: AdviceInputs["notOpened"]) => new Set(marked.filter((m) => m.shop_id === id).map((m) => m.day));
    const shut = daysOf(notOpened);
    // Records win over the calendar, today's too: a day with sales was open, whatever was said of it.
    const rests = (d: string) => !traded.has(d) && (closesWeekly(closingDays, id, d) || shut.has(d));
    const opens = (d: string) => traded.has(d) || (!holidays.has(d) && !rests(d));
    const part = daysOf(partDays);
    const totals = daysOf(totalDays);
    const whole = new Set(week.filter((d) => traded.has(d) && !part.has(d) && !totals.has(d)));
    const openDays = week.filter(opens).length;

    const gaps = currency.shops.find((s) => s.shop_id === id);
    const recorded = gaps && { gapBefore: gaps.gap_before, gapOnDay: gaps.gap_on_day, restartDay: gaps.restart_day ?? (gaps.restarted ? today : null) };
    // Off for part of today and on again: what it sold meanwhile is not written down.
    const lostToday = withGapDays({ gapBefore: null, gapOnDay: false, restartDay: recorded?.restartDay }, part, today).gapOnDay;
    const since = new Map(currency.since.filter((s) => s.shop_id === id).map((s) => [s.product_id, s.day]));
    const known = stillSelling(now)
      ? (first: string | undefined) =>
          first === undefined || (!lostToday && stockKnownNow(first, withGapDays(recorded && { ...recorded, restarted: gaps.restarted }, part, today), { tillOn: !tillsOff.includes(id), opens: opens(today), now }))
      : // Closed: today is a day like the others, and counts as tomorrow morning's order will count it.
        (first: string | undefined) => stockKnownAtStart(first, withGapDays(recorded && { ...recorded, gapOnDay: false }, [...part, ...(recorded?.gapOnDay ? [today] : [])], addDays(today, 1)));
    const stock = new Map(history.current.filter((r) => r.shop_id === id).map((r) => [r.product_id, r.grams]));
    const unknown = [...since.values()].filter((first) => !known(first)).length;
    // All that moved but the sales and the counts: deliveries and transfers, less what was thrown away. A restart takes away what was there, and that was received.
    const received = perProduct(days.filter((d) => d.day >= receivedFrom && d.day <= last), (d) => {
      // A count corrects the record: nothing came in with it.
      const moved = d.net_grams + d.sold_grams - (d.count_grams ?? 0);
      return d.day === recorded?.restartDay ? Math.max(0, moved) : moved;
    });

    return {
      id,
      name,
      opensOn: (d) => !rests(d) && !holidays.has(d),
      opensThen: !rests(day),
      tillOn: !tillsOff.includes(id),
      selling: stillSelling(now) && opens(today),
      openDays,
      soldOn: whole,
      soldDays: whole.size,
      salesKnown: whole.size > 0 && (whole.size >= ENOUGH_DAYS || whole.size === openDays),
      soldBefore: perProduct(days.filter((d) => whole.has(d.day)), (d) => d.sold_grams),
      soldToday: perProduct(days.filter((d) => d.day === today), (d) => d.sold_grams),
      received,
      receives: [...received.values()].some((grams) => grams > 0),
      stockOf: (product) => (known(since.get(product)) ? (stock.get(product) ?? 0) : null),
      stockKnown: unknown * 2 <= since.size,
    };
  });
}
