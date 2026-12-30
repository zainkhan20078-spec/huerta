import "server-only";
import { z } from "zod";
import { SHOP_IDS } from "@/lib/contracts";
import type { StockCurrency } from "@/lib/day-close/build";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt } from "@/lib/supabase/values";
import { daysUpTo } from "@/lib/forecast/whole-days";
import { tillPartDays } from "@/lib/till-days";
import { daysBetween } from "@/lib/time";
import { loadTillChanges } from "@/lib/till-days-data";

/**
 * What the day close and the closing message read, besides sales and stock, to say what is not
 * known: which tills are off, the days one was switched halfway and stock_currency().
 */

const StockCurrencySchema: z.ZodType<StockCurrency> = z.object({
  shops: z.array(
    z.object({ shop_id: DbInt, gap_before: z.iso.date().nullable(), gap_on_day: z.boolean(), restarted: z.boolean().optional(), restart_day: z.iso.date().nullish() }),
  ),
  since: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date() })),
});

export const loadStockCurrency = (client: ServiceClient, day: string): Promise<StockCurrency> => callRpc(client, "stock_currency", { p_day: day }, StockCurrencySchema);

export const tillOffShops = (switches: readonly FeatureOverride[]): number[] => SHOP_IDS.filter((shop) => !isOn(switches, "till", shop));

const TotalsSchema = z.array(z.object({ id: DbId, shop_id: DbInt, day_from: z.iso.date(), day_to: z.iso.date() }));

/** The days from `from` on with a scale's total and no products of it: what was sold is not known by product, whatever the tickets have. "Hoy no se usó" and 0,00 € are none. */
export async function loadTotalDays(client: ServiceClient, from: string): Promise<Array<{ shop_id: number; day: string }>> {
  const totals = readRows("scale_bookings.totals", TotalsSchema, await client.from("scale_bookings").select("id, shop_id, day_from, day_to").eq("has_products", false).is("replaced_at", null).gte("day_to", from));
  if (totals.length === 0) return [];
  const used = readRows("scale_reports.used", z.array(z.object({ booking_id: DbId })), await client.from("scale_reports").select("booking_id").eq("unused", false).neq("printed_total", 0).in("booking_id", totals.map((t) => t.id)));
  const sold = new Set(used.map((r) => r.booking_id));
  return totals.filter((t) => sold.has(t.id)).flatMap((t) => daysUpTo(t.day_to, daysBetween(t.day_from, t.day_to) + 1).map((day) => ({ shop_id: t.shop_id, day })));
}

/** Changes of a till are rare: all of them are read. */
const EVER = "2000-01-01";

const BookedSchema = z.array(z.object({ shop_id: DbInt, day_from: z.iso.date(), day_to: z.iso.date() }));

/**
 * The days on which a shop's till was switched halfway (src/lib/till-days.ts), but for those of which every article its scales
 * sold was typed in: with the tickets that is all of it. As private.till_part_days().
 */
export async function loadPartDays(client: ServiceClient, switches: readonly FeatureOverride[]): Promise<Array<{ shop_id: number; day: string }>> {
  const changes = await loadTillChanges(client, EVER, switches);
  const days = SHOP_IDS.flatMap((shop) => [...tillPartDays(changes, shop)].map((day) => ({ shop_id: shop, day })));
  if (days.length === 0) return days;
  const found = await client.from("scale_bookings").select("shop_id, day_from, day_to").eq("has_products", true).is("replaced_at", null).in("day_to", [...new Set(days.map((d) => d.day))]);
  const typed = new Set(readRows("scale_bookings.whole_days", BookedSchema, found).filter((b) => b.day_from === b.day_to).map((b) => `${b.shop_id}:${b.day_to}`));
  return days.filter((d) => !typed.has(`${d.shop_id}:${d.day}`));
}
