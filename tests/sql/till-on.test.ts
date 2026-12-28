import { describe, expect, it } from "vitest";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { supabaseOver } from "../support/pglite-supabase";
import { createTestDb, value } from "./helpers";

/**
 * stock_currency() asks private.till_on whether a till was on at a past moment. It must answer
 * as isOn() answered then (src/lib/features/resolve.ts), over the same history of switches.
 */

describe("private.till_on", () => {
  it("agrees with isOn() now and at every earlier moment", { timeout: 120_000 }, async () => {
    const db = await createTestDb();
    try {
      const client = supabaseOver(db);
      const tsNow = async () => {
        const overrides = await loadFeatureOverrides(client);
        return [1, 2, 3].map((shop) => isOn(overrides, "till", shop as 1 | 2 | 3));
      };
      const sqlAt = async (at: string) => Promise.all([1, 2, 3].map(async (shop) => Boolean(await value(db, "private.till_on($1::smallint, $2::timestamptz)", [shop, at]))));
      const instant = async () => String(await value(db, "clock_timestamp()::text"));
      const change = async (changes: Array<{ key: string; shop_id: number | null; enabled: boolean | null }>) => {
        const revision = await value<number>(db, "coalesce((select max(id) from public.feature_setting_changes), 0)::int");
        await db.query("select public.set_feature_settings($1::jsonb, $2, 'owner')", [JSON.stringify(changes), revision]);
      };

      const history: Array<{ at: string; expected: boolean[] }> = [];
      const record = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        history.push({ at: await instant(), expected: await tsNow() });
        await new Promise((resolve) => setTimeout(resolve, 5));
      };

      await record();
      const steps = [
        [{ key: "till", shop_id: 1, enabled: true }],
        [{ key: "till", shop_id: null, enabled: true }],
        [{ key: "till", shop_id: 2, enabled: false }],
        [{ key: "till", shop_id: null, enabled: null }],
        [{ key: "till", shop_id: 1, enabled: null }, { key: "till", shop_id: 3, enabled: true }],
        [{ key: "till", shop_id: null, enabled: false }, { key: "till", shop_id: 2, enabled: null }],
      ];
      for (const step of steps) {
        await change(step);
        await record();
      }

      for (const { at, expected } of history) expect(await sqlAt(at), at).toEqual(expected);
      expect(new Set(history.map((h) => h.expected.join())).size).toBeGreaterThan(3);
    } finally {
      await db.close();
    }
  });

  it("and private.till_is_on, which guards the stock of a transfer, agree with isOn() whatever is stored", { timeout: 120_000 }, async () => {
    const db = await createTestDb();
    try {
      const client = supabaseOver(db);
      const choices = [undefined, true, false] as const;
      const seen = new Set<string>();
      // The owner's choice for the shop and for all, and this installation's default for the shop and for all: any of them may be missing.
      for (const own of choices) for (const all of choices) for (const ownDefault of choices) for (const allDefault of choices) {
        await db.query("delete from public.feature_settings where key = 'till'");
        for (const [shop, enabled, baseline] of [[1, own, false], [null, all, false], [1, ownDefault, true], [null, allDefault, true]] as const) {
          if (enabled !== undefined) await db.query("insert into public.feature_settings (key, shop_id, enabled, updated_by, baseline) values ('till', $1, $2, 'test', $3)", [shop, enabled, baseline]);
        }
        const app = isOn(await loadFeatureOverrides(client), "till", 1);
        const stored = JSON.stringify({ own, all, ownDefault, allDefault });
        expect([stored, await value(db, "private.till_is_on(1::smallint)"), await value(db, "private.till_on(1::smallint, clock_timestamp())")]).toEqual([stored, app, app]);
        seen.add(`${stored} ${app}`);
      }
      expect(seen.size).toBe(81);
    } finally {
      await db.close();
    }
  });
});
