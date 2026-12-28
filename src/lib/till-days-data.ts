import "server-only";
import { z } from "zod";
import { SHOP_IDS } from "@/lib/contracts";
import { defaultOf, type FeatureOverride } from "@/lib/features/resolve";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbInt } from "@/lib/supabase/values";
import type { TillChange } from "@/lib/till-days";

const Rows = z.array(z.object({ shop_id: DbInt.nullable(), old_enabled: z.boolean().nullable(), new_enabled: z.boolean().nullable(), changed_at: z.string() }));

/**
 * When each shop's till was really switched, from the Madrid day `from` on. `overrides`: the
 * switches in force (loadFeatureOverrides), which say what a shop without a choice has: choosing
 * what was already the default changes nothing.
 */
export async function loadTillChanges(client: ServiceClient, from: string, overrides: readonly FeatureOverride[]): Promise<TillChange[]> {
  const rows = readRows(
    "feature_setting_changes.till",
    Rows,
    await client.from("feature_setting_changes").select("shop_id, old_enabled, new_enabled, changed_at").eq("key", "till").gte("changed_at", `${from}T00:00:00Z`).order("changed_at"),
  );
  return rows.flatMap((row) =>
    SHOP_IDS.filter((shop) => row.shop_id === null || row.shop_id === shop).flatMap((shop) => {
      const before = row.old_enabled ?? defaultOf(overrides, "till", shop);
      const after = row.new_enabled ?? defaultOf(overrides, "till", shop);
      return before === after ? [] : [{ shop_id: shop, at: row.changed_at, on: after }];
    }),
  );
}
