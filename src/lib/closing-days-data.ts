import "server-only";
import { z } from "zod";
import type { ShopClosingDays } from "@/lib/closing-days";
import { normalizeShops } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbInt } from "@/lib/supabase/values";

const Rows = z.array(
  z.object({
    id: DbInt,
    name: z.string(),
    closed_weekdays: z.array(DbInt).nullable(),
    shop_weekly_closings: z.array(z.object({ from_day: z.iso.date(), weekdays: z.array(DbInt) })).nullish(),
  }),
);

const NotOpenedRows = z.array(z.object({ shop_id: DbInt, day: z.iso.date() }));

/** The days from `from` to `to` on which the owner said a shop did not open. */
export async function loadNotOpened(client: ServiceClient, from: string, to: string): Promise<Array<{ shop_id: number; day: string }>> {
  return readRows("shop_closed_days", NotOpenedRows, await client.from("shop_closed_days").select("shop_id, day").gte("day", from).lte("day", to));
}

/** The three shops with their weekly closing days (null: not set yet) and what they were before. */
export async function loadClosingDays(client: ServiceClient): Promise<ShopClosingDays[]> {
  const rows = readRows("shops", Rows, await client.from("shops").select("id, name, closed_weekdays, shop_weekly_closings(from_day, weekdays)").order("id"));
  return normalizeShops(rows).map((shop) => {
    const row = rows.find((r) => r.id === shop.id);
    const history = (row?.shop_weekly_closings ?? []).map((h) => ({ from: h.from_day, weekdays: h.weekdays })).sort((a, b) => a.from.localeCompare(b.from));
    return { ...shop, weekdays: row?.closed_weekdays ?? null, history };
  });
}
