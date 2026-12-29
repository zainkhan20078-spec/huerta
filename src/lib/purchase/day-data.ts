import "server-only";
import { weeklyClosures } from "@/lib/closing-days";
import { loadClosingDays } from "@/lib/closing-days-data";
import type { FeatureOverride } from "@/lib/features/resolve";
import { loadEvents } from "@/lib/forecast/data";
import { DbError } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { addDays, madridToday } from "@/lib/time";
import { orderSwitches } from "./data";
import { defaultPurchaseDay, NEXT_OPENING_WITHIN, orderingDay } from "./day";

/**
 * The day Compra opens on without a ?dia=. While he writes his orders (orderingDay) it depends on
 * whether he wrote one for today and on which days a shop opens; else it is the released rule.
 */
export async function chooseDay(client: ServiceClient, now: Date, overrides: readonly FeatureOverride[]): Promise<string> {
  if (!orderSwitches(overrides).writing) return defaultPurchaseDay(now);
  const today = madridToday(now);
  const to = addDays(today, NEXT_OPENING_WITHIN);
  const [events, closingDays, written] = await Promise.all([
    loadEvents(client, today, to),
    loadClosingDays(client),
    client.from("purchase_order_lines").select("product_id").eq("market_day", today).not("crates", "is", null).limit(1),
  ]);
  if (written.error) throw new DbError("purchase_order_lines", written.error);
  const closed = new Set([...events.filter((e) => e.shops_closed), ...weeklyClosures(closingDays, today, to)].map((e) => e.event_date));
  return orderingDay(now, { writtenToday: written.data.length > 0, opens: (day) => !closed.has(day) });
}
