import "server-only";
import { ScalePriceStatusSchema, type ScalePriceStatus } from "@/lib/closing/types";
import { SHOP_IDS } from "@/lib/contracts";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { log } from "@/lib/log";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * Which shops with their till off have prices still to key into their scales. [] while the switch is off
 * in every shop (nothing is read then); null when it cannot be read, so that the screen works without it.
 */
export async function loadScalePrices(overrides: readonly FeatureOverride[]): Promise<ScalePriceStatus | null> {
  const shops = SHOP_IDS.filter((shop) => isOn(overrides, "scale_price_list", shop));
  if (shops.length === 0) return [];
  try {
    const status = await callRpc(getServiceClient(), "scale_price_status", {}, ScalePriceStatusSchema);
    return status.filter((s) => shops.some((shop) => shop === s.shop_id));
  } catch (err) {
    log.error("admin.scale_prices_unavailable", {}, err);
    return null;
  }
}
