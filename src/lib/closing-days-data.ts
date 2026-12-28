import "server-only";
import { z } from "zod";
import type { ShopClosingDays } from "@/lib/closing-days";
import { normalizeShops } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbInt } from "@/lib/supabase/values";

const Rows = z.array(z.object({ id: DbInt, name: z.string(), closed_weekdays: z.array(DbInt).nullable() }));

/** The three shops with their weekly closing days (null: not set yet). */
export async function loadClosingDays(client: ServiceClient): Promise<ShopClosingDays[]> {
  const rows = readRows("shops", Rows, await client.from("shops").select("id, name, closed_weekdays").order("id"));
  return normalizeShops(rows).map((shop) => ({ ...shop, weekdays: rows.find((r) => r.id === shop.id)?.closed_weekdays ?? null }));
}
