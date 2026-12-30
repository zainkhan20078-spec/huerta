import "server-only";
import { z } from "zod";
import { displayShopName } from "@/components/pos/shop-display-name";
import { loadDrawers } from "@/lib/admin/cash-data";
import { ClosingOverviewSchema } from "@/lib/closing/types";
import { ShopIdSchema } from "@/lib/contracts";
import type { FeatureKey } from "@/lib/features/registry";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { ShopDaysSchema } from "@/lib/shop-day";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { DbId, DbInt } from "@/lib/supabase/values";
import { addDays, formatTimeMadrid } from "@/lib/time";
import { buildNight, type Night } from "./night";
import { loadOddCounts } from "./night-counts";
import { LOOK_BACK_DAYS, NIGHT_JOB, type RunRow } from "./told";

/** The rows behind the evening the messages tell, and what they have told already. */

const FinishesSchema = z.array(z.object({ shop_id: DbInt, actor: z.string() }));
const NamesSchema = z.array(z.object({ id: DbId, name: z.string() }));
const RunRowsSchema = z.array(z.object({ job_name: z.string(), run_date: z.string(), status: z.string(), started_at: z.string(), details: z.unknown() }));

export async function loadNight(client: ServiceClient, date: string, overrides: readonly FeatureOverride[]): Promise<Night> {
  const [overview, days, shops, finishes] = await Promise.all([
    callRpc(client, "closing_overview", { p_day: date }, ClosingOverviewSchema),
    callRpc(client, "shop_day_sales", { p_from: date, p_to: date }, ShopDaysSchema),
    loadShops(client),
    client.from("till_events").select("shop_id, actor").eq("kind", "day_finish").eq("day", date),
  ]);
  const on = (key: FeatureKey, shopId: number) => {
    const shop = ShopIdSchema.safeParse(shopId);
    return shop.success && isOn(overrides, key, shop.data);
  };
  const [oddCounts, drawers] = await Promise.all([loadOddCounts(client, date, overview.shops), loadDrawers(client, date, shops.map(({ id }) => ({ id, counts: on("cash_count", id) })))]);
  const odd = [...new Set([...overview.shops.flatMap((s) => s.waste.filter((w) => w.doubtful && w.voided_at === null).map((w) => w.product_id)), ...oddCounts.map((c) => c.productId)])];
  const names = odd.length === 0 ? [] : readRows("products.names", NamesSchema, await client.from("products").select("id, name").in("id", odd));
  return buildNight({
    date,
    shops: shops.map(({ id }) => ({ id, name: displayShopName(shops, id) })),
    overview: overview.shops,
    oddCounts,
    days,
    finishes: readRows("till_events.finishes", FinishesSchema, await finishes),
    nameOf: (id) => names.find((n) => n.id === id)?.name ?? "",
    histories: new Map(shops.map(({ id }, i) => [id, drawers[i]?.history ?? []])),
    drawers: new Map(shops.map(({ id }, i) => [id, drawers[i]])),
    on,
  });
}

/** The runs of the days the morning looks back on, and of the mornings since. */
export async function loadRuns(client: ServiceClient, today: string): Promise<RunRow[]> {
  const rows = await client.from("cron_runs").select("job_name, run_date, status, started_at, details").gte("run_date", addDays(today, -LOOK_BACK_DAYS)).lt("run_date", today);
  return readRows("cron_runs", RunRowsSchema, rows);
}

/** When the message of `day` read its figures, "21:50"; null when none went out. */
export async function nightMessageTime(client: ServiceClient, day: string): Promise<string | null> {
  const rows = readRows("cron_runs.night", RunRowsSchema, await client.from("cron_runs").select("job_name, run_date, status, started_at, details").eq("job_name", NIGHT_JOB).eq("run_date", day));
  const row = rows.find((r) => r.status === "ok");
  if (row === undefined) return null;
  const read = z.object({ read_at: z.string() }).safeParse(row.details);
  return formatTimeMadrid(read.success ? read.data.read_at : row.started_at);
}
