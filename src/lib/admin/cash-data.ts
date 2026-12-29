import "server-only";
import { CashDaysSchema, type CashDay } from "@/lib/closing/types";
import { ShopDaysSchema } from "@/lib/shop-day";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";

/** The drawer as the owner reads it. A failed read throws. */

/** One evening of each shop, in the order given; null where the shop does not count its money. */
export async function loadDrawers(client: ServiceClient, day: string, shops: readonly { id: number; counts: boolean }[]): Promise<(CashDay | null)[]> {
  return Promise.all(
    shops.map(async ({ id, counts }) => (counts ? ((await callRpc(client, "cash_days", { p_shop_id: id, p_from: day, p_to: day }, CashDaysSchema))[0] ?? null) : null)),
  );
}

/** One shop's month: its counts, and what each day took by shop_day_sales() for the days nobody counted. */
export async function loadCashMonth(client: ServiceClient, shop: number, from: string, to: string): Promise<{ days: CashDay[]; sales: Map<string, number | null> }> {
  const [days, sales] = await Promise.all([
    callRpc(client, "cash_days", { p_shop_id: shop, p_from: from, p_to: to }, CashDaysSchema),
    callRpc(client, "shop_day_sales", { p_from: from, p_to: to }, ShopDaysSchema),
  ]);
  return { days, sales: new Map(sales.filter((s) => s.shop_id === shop).map((s) => [s.day, s.revenue])) };
}
