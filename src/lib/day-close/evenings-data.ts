import "server-only";
import { z } from "zod";
import { ClosingOverviewSchema, DayCountsSchema, type ClosingOverview, type DayCount } from "@/lib/closing/types";
import { log } from "@/lib/log";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId } from "@/lib/supabase/values";

export interface Evenings {
  closings: ClosingOverview["shops"];
  counts: DayCount[];
  /** Of what was thrown away or counted, also when it was taken back and left no trace in the day's figures. */
  names: ReadonlyMap<string, string>;
}

const NamesSchema = z.array(z.object({ id: DbId, name: z.string() }));
/** Ids per request: the address stays short. */
const IDS = 100;

/** Every shop's evening of `day`. The day's sums never wait for it, nor fail with it: null when it cannot be read. */
export async function loadEvenings(client: ServiceClient, day: string): Promise<Evenings | null> {
  try {
    const [overview, counts] = await Promise.all([
      callRpc(client, "closing_overview", { p_day: day }, ClosingOverviewSchema),
      callRpc(client, "day_counts", { p_from: day, p_to: day }, DayCountsSchema),
    ]);
    const ids = [...new Set([...overview.shops.flatMap((s) => s.waste.map((w) => w.product_id)), ...counts.map((c) => c.product_id)])];
    const pages = await Promise.all(
      Array.from({ length: Math.ceil(ids.length / IDS) }, async (_, i) => readRows("products.names", NamesSchema, await client.from("products").select("id, name").in("id", ids.slice(i * IDS, (i + 1) * IDS)))),
    );
    return { closings: overview.shops, counts, names: new Map(pages.flat().map((p) => [p.id, p.name])) };
  } catch (err) {
    log.error("day_close.evenings_unavailable", { day }, err);
    return null;
  }
}
