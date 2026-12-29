import "server-only";
import { z } from "zod";
import { BuyingInputsSchema } from "@/lib/buying";
import { isWeeklyClosure, weeklyClosures } from "@/lib/closing-days";
import { loadClosingDays, loadNotOpened } from "@/lib/closing-days-data";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import type { StockHistory } from "@/lib/purchase/stock-outs";
import { loadPartDays, loadStockCurrency, tillOffShops } from "@/lib/shop-facts";
import { normalizeShops } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import { callRpc, callRpcAllRows } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { addDays, madridToday } from "@/lib/time";
import type { AdviceInputs } from "./advice";
import { FIESTA_WINDOW_DAYS, type CalendarEventRow, type ForecastProductRow } from "./advisor";
import { usualOrders } from "./usual";
import { shopFacts } from "./shop-facts";

/**
 * Every read behind the buying advice, for the message and the screen alike, Zod-parsed: a failed
 * one or an unexpected shape throws DbError.
 *
 * Of forecast_inputs() only the products and their usual orders are used. Its sums cannot tell a
 * shop that sold nothing from one whose sales nobody wrote down; stock_history() can.
 *
 * Events are read from v_calendar_events, never from the calendar_events table: the view resolves
 * affected_product_patterns (e.g. 'Nochevieja – uvas' → {uva%blanca%}) into affected_product_ids
 * and omits targeted rows that match no product, so "no ids and no categories" always means
 * "applies to everything". Every view column is nullable in the generated types; the event fields
 * the table declares NOT NULL are still required here (a null throws).
 */

/** Days read before today (or an earlier day bought for): the 7 averaged, and the 14 that say what each shop receives. */
export const HISTORY_DAYS = 14;
/** The usual order looks at the last four same weekdays before the day bought for. */
const USUAL_DAYS = 28;
/** How far ahead of the day bought for the calendar is read, for the next open day. */
export const CALENDAR_SEARCH_DAYS = 14;

const ProductRowsSchema = z.array(
  z.object({
    product_id: DbId,
    product_name: z.string(),
    category_bracket: z.string(),
    default_crate_weight_grams: DbInt,
    configured_baseline_crates: DbInt.nullable(),
    historical_baseline_crates: DbNum.nullable(),
  }),
);

const EventRowsSchema = z.array(
  z.object({
    event_date: z.iso.date(),
    event_name: z.string(),
    demand_multiplier: DbNum,
    affected_categories: z.array(z.string()).nullable().transform((v) => v ?? []),
    affected_product_ids: z.array(z.string()).nullable().transform((v) => v ?? []),
    shops_closed: z.boolean(),
  }),
);

const StockRow = z.object({ shop_id: DbInt, product_id: DbId, grams: DbInt });

const HistorySchema: z.ZodType<StockHistory> = z.object({
  current: z.array(StockRow),
  opening: z.array(StockRow),
  days: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date(), net_grams: DbInt, sold_grams: DbInt, count_grams: DbInt.optional() })),
  unpublished: z.array(z.object({ shop_id: DbInt, product_id: DbId, crates: DbInt })),
});

/** The products on sale, with their usual orders of `day`'s weekday. */
export async function loadProducts(client: ServiceClient, day: string): Promise<ForecastProductRow[]> {
  // In pages: PostgREST would silently drop the products past its max_rows.
  return callRpcAllRows(client, "forecast_inputs", { p_day: day }, ProductRowsSchema, (r) => r.product_id);
}

/** The calendar's holidays and fiestas of a range of days. The days every shop rests come from the shops themselves (weeklyClosures). */
export async function loadEvents(client: ServiceClient, from: string, to: string): Promise<CalendarEventRow[]> {
  const events = await client
    .from("v_calendar_events")
    .select("event_date, event_name, demand_multiplier, affected_categories, affected_product_ids, shops_closed")
    .gte("event_date", from)
    .lte("event_date", to)
    .order("event_date")
    .order("event_name");
  return readRows("v_calendar_events", EventRowsSchema, events).filter((e) => !isWeeklyClosure(e.affected_product_ids));
}

/**
 * `day` may be past (the job's ?date=): its history ends the day before, with the stock of now.
 * `switches`: those of the request, when they have been asked for already.
 */
export async function readAdvice(client: ServiceClient, day: string, now: Date, switches: Promise<readonly FeatureOverride[]> = loadFeatureOverrides(client)): Promise<AdviceInputs> {
  const today = madridToday(now);
  const past = day < today;
  const from = addDays(past ? day : today, -HISTORY_DAYS);
  const to = addDays(day, CALENDAR_SEARCH_DAYS);
  const [products, events, history, currency, closingDays, notOpened, overrides, partDays] = await Promise.all([
    loadProducts(client, day),
    loadEvents(client, from, to),
    callRpc(client, "stock_history", { p_from: from, p_to: past ? addDays(day, -1) : today }, HistorySchema),
    loadStockCurrency(client, today),
    loadClosingDays(client),
    loadNotOpened(client, from, today),
    switches,
    switches.then((overrides) => loadPartDays(client, overrides)),
  ]);
  const read: AdviceInputs = {
    day,
    now,
    shops: normalizeShops(closingDays),
    products,
    // A holiday on the shops' day off is still the holiday.
    calendar: [...events, ...weeklyClosures(closingDays, from, to).filter((w) => !events.some((e) => e.shops_closed && e.event_date === w.event_date))],
    history,
    currency,
    closingDays,
    notOpened,
    tillsOff: tillOffShops(overrides),
    partDays,
  };
  if (isOn(overrides, "buy_order")) return withUsualOrders(client, read);
  // Without his order only the counts are wanted, and only where a shop's sales or stock are not known.
  const wanted = read.tillsOff.length > 0 || read.currency.since.length > 0 || shopFacts(read).some((s) => s.opensThen && !s.salesKnown);
  return wanted ? { ...read, buying: await callRpc(client, "buying_inputs", { p_day: read.day }, BuyingInputsSchema) } : read;
}

/**
 * While he writes his orders, the usual order of a weekday leaves out the days a fiesta moved, and what
 * was bought on fewer than half of them is no usual order (usualOrders). What he set by hand stays.
 */
async function withUsualOrders(client: ServiceClient, read: AdviceInputs): Promise<AdviceInputs> {
  const [buying, fiestas] = await Promise.all([
    callRpc(client, "buying_inputs", { p_day: read.day }, BuyingInputsSchema),
    loadEvents(client, addDays(read.day, -USUAL_DAYS), addDays(read.day, FIESTA_WINDOW_DAYS)),
  ]);
  const usual = usualOrders(buying.usual, read.products, fiestas);
  return { ...read, buying, usual, products: read.products.map((p) => ({ ...p, historical_baseline_crates: usual.get(p.product_id)?.crates ?? null })) };
}
