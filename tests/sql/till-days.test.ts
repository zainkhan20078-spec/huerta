import { describe, expect, it } from "vitest";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadFeatureOverrides } from "@/lib/features/server";
import { loadTillChanges } from "@/lib/till-days-data";
import { supabaseOver } from "../support/pglite-supabase";
import { setupTestDb } from "./helpers";

/** The till's changes as set_feature_settings() writes them down. */

const db = setupTestDb();
const client = (): ServiceClient => supabaseOver(db());

let revision = 0;
async function set(shop_id: number, enabled: boolean | null): Promise<void> {
  await db().query("select public.set_feature_settings($1::jsonb, $2, 'owner')", [JSON.stringify([{ key: "till", shop_id, enabled }]), revision]);
  revision += 1;
}

describe("loadTillChanges", () => {
  it("gives the real changes of each shop from a day on, and none that changed nothing", async () => {
    // A clean install: the tills are off until the owner switches them on.
    await set(1, false); // chosen what it already was
    await set(1, true);
    await set(2, true);
    await set(2, null); // back to the default: off
    await db().query("insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_by, changed_at) values ('till', 3, null, true, 'owner', '2020-01-01T10:00:00Z'), ('waste', 1, null, false, 'owner', now())");
    const today = new Date().toISOString().slice(0, 10);
    const changes = await loadTillChanges(client(), today, await loadFeatureOverrides(client()));
    expect(changes.map((c) => [c.shop_id, c.on])).toEqual([[1, true], [2, true], [2, false]]);
    expect(changes.every((c) => c.at.startsWith(today))).toBe(true);
  });
});
