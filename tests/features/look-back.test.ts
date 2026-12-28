import { describe, expect, it, vi } from "vitest";
import { FEATURE_KEYS, FEATURES, isFeatureKey, type FeatureKey } from "@/lib/features/registry";
import { isOn, overridesAt, type FeatureOverride, type PastChange } from "@/lib/features/resolve";
import type { ServiceClient } from "@/lib/supabase/server";

const { requireFeatureAt } = await import("@/lib/features/server");

/** What a tablet queued is judged by the switches as they were when it was made. */

const change = (id: number, hour: string, old_enabled: boolean | null, shop_id: number | null = 3, key = "waste"): PastChange => ({ id, key, shop_id, old_enabled, changed_at: `2026-12-28T${hour}:00Z` });
const at = (hour: string) => new Date(`2026-12-28T${hour}:00Z`);

describe("overridesAt", () => {
  // Default (on) until 10:00, off until 12:00, on until 14:00, then off.
  const changes = [change(1, "10:00", null), change(2, "12:00", false), change(3, "14:00", true)];
  const now: FeatureOverride[] = [{ key: "waste", shop_id: 3, enabled: false }, { key: "waste", shop_id: 1, enabled: false }];

  it.each([["09:59", true], ["10:00", false], ["11:59", false], ["12:00", true], ["13:30", true], ["14:00", false], ["23:00", false]] as const)("at %s the switch was %s", (hour, on) => {
    expect(isOn(overridesAt(now, changes, at(hour)), "waste", 3)).toBe(on);
    // Another shop's switch did not move.
    expect(isOn(overridesAt(now, changes, at(hour)), "waste", 1)).toBe(false);
  });

  it("keeps an installation's own defaults, and does not mind the order of the history", () => {
    const baseline: FeatureOverride = { key: "till", shop_id: 1, enabled: true, baseline: true };
    const past = overridesAt([baseline, { key: "till", shop_id: 1, enabled: false }], [change(9, "12:00", null, 1, "till")], at("08:00"));
    expect(past).toEqual([baseline]);
    expect(overridesAt(now, [...changes].reverse(), at("11:00"))).toEqual(overridesAt(now, changes, at("11:00")));
  });
});

describe("requireFeatureAt", () => {
  function client(overrides: FeatureOverride[], changes: PastChange[] | Error) {
    const history = vi.fn(async () =>
      changes instanceof Error
        ? { data: null, error: { message: changes.message } }
        : { data: { revision: changes.length, overrides, changes: changes.map((c) => ({ ...c, new_enabled: null, changed_by: "owner", changed_from: null })) }, error: null },
    );
    // Only the two reads the switches make.
    const db = { from: () => ({ select: async () => ({ data: overrides, error: null }) }), rpc: history };
    return { db: db as unknown as ServiceClient, history };
  }
  const off: FeatureOverride[] = [{ key: "waste", shop_id: 3, enabled: false }];

  it("accepts what was queued before the owner switched the feature off, and refuses what came after", async () => {
    const { db } = client(off, [change(1, "12:00", null)]);
    await expect(requireFeatureAt("waste", 3, at("11:00"), db)).resolves.toBeUndefined();
    await expect(requireFeatureAt("waste", 3, at("12:30"), db)).rejects.toMatchObject({ status: 403, code: "FEATURE_OFF" });
  });

  it("does not read the history while the feature is on", async () => {
    const { db, history } = client([], []);
    await requireFeatureAt("waste", 3, at("11:00"), db);
    expect(history).not.toHaveBeenCalled();
  });

  it("fails as a server error when the history cannot be read, so the tablet tries again", async () => {
    const { db } = client(off, new Error("down"));
    await expect(requireFeatureAt("waste", 3, at("11:00"), db)).rejects.not.toMatchObject({ code: "FEATURE_OFF" });
  });
});

describe("features agreed and not built", () => {
  const PENDING: readonly FeatureKey[] = [
    "close_shop", "scale_sales", "cash_count", "scale_price_list", "shelf_count", "packaged_goods", "purchase_check", "product_tax", "keep_price", "direct_price", "buy_order", "buy_budget",
  ];

  it("have their switch, stay out of the owner's menu and are off until somebody finishes them", () => {
    const pending = PENDING.filter((key) => FEATURES[key].pending);
    expect(FEATURE_KEYS.filter((key) => pending.includes(key))).toEqual([]);
    for (const key of pending) {
      const stored: FeatureOverride[] = [null, 1, 2, 3].map((shop_id) => ({ key, shop_id, enabled: true }));
      expect([key, isOn([], key), isOn(stored, key), isOn(stored, key, 2)]).toEqual([key, false, false, false]);
    }
    for (const key of PENDING) {
      expect(isFeatureKey(key)).toBe(true);
      // Counting the drawer waits for the labour adviser; everything else is on once it is finished.
      expect(FEATURES[key].defaultOn, key).toBe(key !== "cash_count");
      // Card and Bizum in the drawer, the scale total and the counts are for shops without a till too.
      expect(FEATURES[key].requires ?? [], key).not.toContain("till");
    }
    // What each shop does at closing is switched shop by shop.
    expect(PENDING.filter((key) => FEATURES[key].perShop)).toEqual(["close_shop", "scale_sales", "cash_count", "scale_price_list", "shelf_count"]);
    // Without "Cerrar tienda" none of its steps is offered; waste and the scale's prices do not need it.
    expect(PENDING.filter((key) => FEATURES[key].requires?.includes("close_shop"))).toEqual(["scale_sales", "cash_count", "shelf_count"]);
  });
});
