import "server-only";
import { z } from "zod";
import { isWeeklyClosure } from "@/lib/closing-days";
import { readRows } from "@/lib/supabase/read";
import { callRpcAllRows } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { addDays } from "@/lib/time";
import { FIESTA_WINDOW_DAYS, type CalendarEventRow, type ForecastInputRow } from "./advisor";

/**
 * Loads forecast_inputs(D) and the calendar events of [D, D+4], Zod-parsed; a failed read or
 * an unexpected shape throws DbError. Events are read from v_calendar_events, never from the
 * calendar_events table: the view resolves affected_product_patterns (e.g. 'Nochevieja – uvas'
 * → {uva%blanca%}) into affected_product_ids and omits targeted rows that match no product, so
 * "no ids and no categories" always means "applies to everything". Every view column is
 * nullable in the generated types; the event fields the table declares NOT NULL are still
 * required here (a null throws). Weekly closing days count only for D itself: a shop's usual
 * day off needs no "buy for one more day" notice.
 */

const ForecastRowsSchema = z.array(
  z.object({
    product_id: DbId,
    product_name: z.string(),
    category_bracket: z.string(),
    default_crate_weight_grams: DbInt,
    grams_sold_7d: DbInt,
    open_days_7d: DbInt,
    current_stock_grams: DbInt,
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

export async function loadForecastInputs(client: ServiceClient, date: string): Promise<{ rows: ForecastInputRow[]; events: CalendarEventRow[] }> {
  const [rows, events] = await Promise.all([
    // In pages: PostgREST would silently drop the products past its max_rows.
    callRpcAllRows(client, "forecast_inputs", { p_day: date }, ForecastRowsSchema, (r) => r.product_id),
    client
      .from("v_calendar_events")
      .select("event_date, event_name, demand_multiplier, affected_categories, affected_product_ids, shops_closed")
      .gte("event_date", date)
      .lte("event_date", addDays(date, FIESTA_WINDOW_DAYS))
      .order("event_date")
      .order("event_name"),
  ]);
  return { rows, events: readRows("v_calendar_events", EventRowsSchema, events).filter((e) => e.event_date === date || !isWeeklyClosure(e.affected_product_ids)) };
}
