import "server-only";
import { loadDrawers } from "@/lib/admin/cash-data";
import { closingDayAt } from "@/lib/closing/closing-day";
import { typedToTell } from "@/lib/closing/typed-figures";
import { ClosingOverviewSchema } from "@/lib/closing/types";
import { ShopIdSchema } from "@/lib/contracts";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { log } from "@/lib/log";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { closingLines, eveningBefore, type ClosingLines } from "./closing-lines";

/** The shops' evenings for Resumen. The screen never fails with them: null when they cannot be read. */
export async function loadClosingLines(now: Date, overrides: readonly FeatureOverride[], nameOf: (shopId: number) => string): Promise<ClosingLines | null> {
  const on = (key: Parameters<typeof isOn>[1], shopId: number) => {
    const shop = ShopIdSchema.safeParse(shopId);
    return shop.success && isOn(overrides, key, shop.data);
  };
  if (!isOn(overrides, "close_shop")) return null;
  const before = eveningBefore(now);
  const day = before ?? closingDayAt(now);
  try {
    const client = getServiceClient();
    const { shops } = await callRpc(client, "closing_overview", { p_day: day }, ClosingOverviewSchema);
    // As Cierre says it: "cuadra" alone would deny what stands there.
    const drawers = await loadDrawers(client, day, shops.map((s) => ({ id: s.shop_id, counts: s.finished_at !== null && s.cash.status !== "none" && on("cash_count", s.shop_id) })));
    const look = (shopId: number) => drawers.some((d, i) => shops[i].shop_id === shopId && d !== null && typedToTell(d) !== null);
    return closingLines(shops, { day, look, nameOf, on, href: isOn(overrides, "day_close"), before: before !== null });
  } catch (err) {
    log.error("dashboard.closings_unavailable", { day }, err);
    return null;
  }
}
