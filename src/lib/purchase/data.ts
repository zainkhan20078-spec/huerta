import "server-only";
import { z } from "zod";
import { loadClosingDays } from "@/lib/closing-days-data";
import { loadForecastInputs } from "@/lib/forecast/data";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { addDays, madridToday } from "@/lib/time";
import { buildPurchase, CALENDAR_SEARCH_DAYS, HISTORY_DAYS, type PurchaseInputs } from "./build";
import { stillSelling } from "./day";
import type { StockHistory } from "./stock-outs";
import type { PurchaseView } from "./types";

/**
 * The reads of /admin/compra: the forecast inputs exactly as the 04:30 job loads them
 * (loadForecastInputs), the stock history that explains them, and the calendar.
 */

const StockRow = z.object({ shop_id: DbInt, product_id: DbId, grams: DbInt });

const HistorySchema: z.ZodType<StockHistory> = z.object({
  current: z.array(StockRow),
  opening: z.array(StockRow),
  days: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date(), net_grams: DbInt, sold_grams: DbInt })),
  unpublished: z.array(z.object({ shop_id: DbInt, product_id: DbId, crates: DbInt })),
});

const CurrencySchema = z.object({
  shops: z.array(z.object({ shop_id: DbInt, gap_before: z.iso.date().nullable(), gap_on_day: z.boolean() })),
  since: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date() })),
});

const CalendarRows = z.array(
  z.object({
    event_date: z.iso.date(),
    event_name: z.string(),
    shops_closed: z.boolean(),
    demand_multiplier: DbNum,
    affected_categories: z.array(z.string()).nullable().transform((v) => v ?? []),
    affected_product_ids: z.array(z.string()).nullable().transform((v) => v ?? []),
  }),
);

/** The rows behind one day's order. */
export async function readPurchase(client: ServiceClient, day: string, now: Date): Promise<PurchaseInputs> {
  const today = madridToday(now);
  const [forecast, openToday, history, currency, calendar, closingDays, shops] = await Promise.all([
    loadForecastInputs(client, day),
    // What is still expected to sell today will not be there on `day`.
    day > today && stillSelling(now) ? loadForecastInputs(client, today) : null,
    callRpc(client, "stock_history", { p_from: addDays(day, -HISTORY_DAYS), p_to: addDays(day, -1) }, HistorySchema),
    callRpc(client, "stock_currency", { p_day: today }, CurrencySchema),
    client
      .from("v_calendar_events")
      .select("event_date, event_name, shops_closed, demand_multiplier, affected_categories, affected_product_ids")
      .gte("event_date", addDays(day, -HISTORY_DAYS))
      .lte("event_date", addDays(day, CALENDAR_SEARCH_DAYS))
      .order("event_date")
      .order("event_name"),
    loadClosingDays(client),
    loadShops(client),
  ]);
  return { day, now, shops, forecast, openToday, history, currency, closingDays, calendar: readRows("v_calendar_events", CalendarRows, calendar) };
}

export async function loadPurchase(client: ServiceClient, day: string, now: Date): Promise<PurchaseView> {
  return buildPurchase(await readPurchase(client, day, now));
}
