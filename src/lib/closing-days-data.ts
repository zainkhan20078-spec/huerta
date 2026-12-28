import "server-only";
import { z } from "zod";
import type { ShopClosingDays } from "@/lib/closing-days";
import { normalizeShops } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbInt } from "@/lib/supabase/values";

const Rows = z.array(z.object({ id: DbInt, name: z.string(), closed_weekdays: z.array(DbInt).nullable() }));

const NotOpenedRows = z.array(z.object({ shop_id: DbInt, day: z.iso.date() }));

/** The days from `from` to `to` on which the owner said a shop did not open. */
export async function loadNotOpened(client: ServiceClient, from: string, to: string): Promise<Array<{ shop_id: number; day: string }>> {
  return readRows("shop_closed_days", NotOpenedRows, await client.from("shop_closed_days").select("shop_id, day").gte("day", from).lte("day", to));
}

/** The three shops with their weekly closing days (null: not set yet). */
export async function loadClosingDays(client: ServiceClient): Promise<ShopClosingDays[]> {
  const rows = readRows("shops", Rows, await client.from("shops").select("id, name, closed_weekdays").order("id"));
  return normalizeShops(rows).map((shop) => ({ ...shop, weekdays: rows.find((r) => r.id === shop.id)?.closed_weekdays ?? null }));
}
