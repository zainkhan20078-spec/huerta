import "server-only";
import { z } from "zod";
import { isWeeklyClosure, weeklyClosures } from "@/lib/closing-days";
import { loadClosingDays } from "@/lib/closing-days-data";
import { SHOP_IDS } from "@/lib/contracts";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import type { StockHistory } from "@/lib/purchase/stock-outs";
import { readRows } from "@/lib/supabase/read";
import { callRpc, callRpcAllRows } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { loadTillChanges } from "@/lib/till-days-data";
import { addDays, madridToday } from "@/lib/time";
import type { AdviceInputs } from "./advice";
import type { CalendarEventRow, ForecastProductRow } from "./advisor";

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
  days: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date(), net_grams: DbInt, sold_grams: DbInt })),
  unpublished: z.array(z.object({ shop_id: DbInt, product_id: DbId, crates: DbInt })),
});

const CurrencySchema = z.object({
  shops: z.array(z.object({ shop_id: DbInt, gap_before: z.iso.date().nullable(), gap_on_day: z.boolean(), restarted: z.boolean().optional(), restart_day: z.iso.date().nullish() })),
  since: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date() })),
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

/** `day` may be past (the job's ?date=): its history ends the day before, with the stock of now. */
export async function readAdvice(client: ServiceClient, day: string, now: Date): Promise<AdviceInputs> {
  const today = madridToday(now);
  const past = day < today;
  const from = addDays(past ? day : today, -HISTORY_DAYS);
  const to = addDays(day, CALENDAR_SEARCH_DAYS);
  const switches = loadFeatureOverrides(client);
  const [products, events, history, currency, closingDays, overrides, tillChanges, shops] = await Promise.all([
    loadProducts(client, day),
    loadEvents(client, from, to),
    callRpc(client, "stock_history", { p_from: from, p_to: past ? addDays(day, -1) : today }, HistorySchema),
    callRpc(client, "stock_currency", { p_day: today }, CurrencySchema),
    loadClosingDays(client),
    switches,
    switches.then((overrides) => loadTillChanges(client, from, overrides)),
    loadShops(client),
  ]);
  return {
    day,
    now,
    shops,
    products,
    // A holiday on the shops' day off is still the holiday.
    calendar: [...events, ...weeklyClosures(closingDays, from, to).filter((w) => !events.some((e) => e.shops_closed && e.event_date === w.event_date))],
    history,
    currency,
    closingDays,
    tillsOn: SHOP_IDS.filter((shop) => isOn(overrides, "till", shop)),
    tillChanges,
  };
}
