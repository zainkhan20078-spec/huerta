import "server-only";
import { z } from "zod";
import { SHOP_IDS } from "@/lib/contracts";
import type { StockCurrency } from "@/lib/day-close/build";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt } from "@/lib/supabase/values";
import { tillPartDays } from "@/lib/till-days";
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

/** Changes of a till are rare: all of them are read. */
const EVER = "2000-01-01";

/** The days on which a shop's till was switched halfway (src/lib/till-days.ts). */
export async function loadPartDays(client: ServiceClient, switches: readonly FeatureOverride[]): Promise<Array<{ shop_id: number; day: string }>> {
  const changes = await loadTillChanges(client, EVER, switches);
  return SHOP_IDS.flatMap((shop) => [...tillPartDays(changes, shop)].map((day) => ({ shop_id: shop, day })));
}
