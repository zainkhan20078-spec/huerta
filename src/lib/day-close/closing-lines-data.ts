import "server-only";
import { closingDayAt } from "@/lib/closing/closing-day";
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
    const { shops } = await callRpc(getServiceClient(), "closing_overview", { p_day: day }, ClosingOverviewSchema);
    return closingLines(shops, { day, nameOf, on, href: isOn(overrides, "day_close"), before: before !== null });
  } catch (err) {
    log.error("dashboard.closings_unavailable", { day }, err);
    return null;
  }
}
