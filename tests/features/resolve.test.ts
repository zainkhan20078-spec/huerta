import { describe, expect, it } from "vitest";
import type { Product } from "@/lib/contracts";
import { FEATURE_KEYS, FEATURES, type FeatureKey } from "@/lib/features/registry";
import {
  alsoStopped,
  applyChanges,
  changeProblem,
  isOn,
  keepOneAdditions,
  missingRequirements,
  NO_OVERRIDES,
  paymentMethodsOn,
  switchValue,
  WHEN_UNKNOWN,
  type FeatureChange,
  type FeatureOverride,
} from "@/lib/features/resolve";
import { keepWithheld, withholdFromTill, withoutOffers } from "@/lib/features/till";
import { inventoryFromRows, notCurrentFromRows, shownStockOf, stockGrams, unitsFromRows } from "@/lib/pos/catalog";
import type { PosInventoryResponse } from "@/lib/pos/schemas";

const off = (key: FeatureKey, shop_id: number | null = null): FeatureOverride => ({ key, shop_id, enabled: false });
const on = (key: FeatureKey, shop_id: number | null = null): FeatureOverride => ({ key, shop_id, enabled: true });
const set = (key: FeatureKey, shop_id: 1 | 2 | 3 | null, enabled: boolean): FeatureChange => ({ key, shop_id, enabled });
const allTillsOff = [off("till", 1), off("till", 2), off("till", 3)];
/** An installation that was already selling: the migration keeps its tills on. */
const selling: FeatureOverride[] = [1, 2, 3].map((shop_id) => ({ key: "till", shop_id, enabled: true, baseline: true }));

describe("what is on", () => {
  it("starts a new installation with the tills off, and a selling one with all but the simulator", () => {
    const offIn = (overrides: readonly FeatureOverride[]) => FEATURE_KEYS.filter((key) => !isOn(overrides, key, FEATURES[key].perShop ? 1 : null));
    // Packaged goods are for shops that charge on the tablet: where none does they start off (DECISIONS 49).
    expect(offIn(NO_OVERRIDES)).toEqual(["till", "payment_cash", "payment_card", "payment_bizum", "scale_simulator", "cash_count", "packaged_goods"]);
    expect(offIn(selling)).toEqual(["scale_simulator", "cash_count"]);
  });

  it("takes an installation's default per shop, under the owner's choice", () => {
    const demo: FeatureOverride[] = [1, 2].map((shop_id) => ({ key: "till", shop_id, enabled: true, baseline: true }));
    expect([1, 2, 3].map((shop) => isOn(demo, "till", shop as 1 | 2 | 3))).toEqual([true, true, false]);
    expect(isOn([...demo, off("till", 1), on("till", 3)], "till", 1)).toBe(false);
    expect(isOn([...demo, off("till", 1), on("till", 3)], "till", 3)).toBe(true);
  });

  it("keeps every till on when nothing is known, so a failure never stops a sale", () => {
    for (const shop of [1, 2, 3] as const) {
      expect(isOn(WHEN_UNKNOWN, "till", shop)).toBe(true);
      expect(paymentMethodsOn(WHEN_UNKNOWN, shop)).toEqual(["cash", "card", "bizum"]);
    }
    expect(isOn(WHEN_UNKNOWN, "scale_simulator", 1)).toBe(false);
  });

  it("lets an installation default the simulator on without overriding the owner", () => {
    const demo: FeatureOverride = { key: "scale_simulator", shop_id: null, enabled: true, baseline: true };
    expect(isOn([demo], "scale_simulator", 2)).toBe(true);
    expect(isOn([demo, off("scale_simulator", 2)], "scale_simulator", 2)).toBe(false);
    expect(isOn([demo, off("scale_simulator", 2)], "scale_simulator", 1)).toBe(true);
  });

  it("takes the shop's switch over the one for every shop", () => {
    const overrides = [off("waste"), on("waste", 2)];
    expect(isOn(overrides, "waste", 1)).toBe(false);
    expect(isOn(overrides, "waste", 2)).toBe(true);
    // Without a shop: on somewhere.
    expect(isOn(overrides, "waste")).toBe(true);
  });

  it("ignores unknown keys and shops, and never switches a locked feature off", () => {
    const junk: FeatureOverride[] = [{ key: "from_a_newer_version", shop_id: null, enabled: false }, off("waste", 9)];
    expect(isOn(junk, "waste", 1)).toBe(true);
    for (const key of ["pin_access", "sales_sync", "stock_ledger", "feature_menu"] as const) expect(isOn([off(key)], key)).toBe(true);
  });

  it("stops what needs a feature that is off, in that shop only", () => {
    const overrides = [off("other_shop_stock", 2)];
    expect(isOn(overrides, "transfers", 2)).toBe(false);
    expect(isOn(overrides, "transfers", 1)).toBe(true);
    expect(switchValue(overrides, "transfers", 2)).toBe(true);
    expect(missingRequirements(overrides, "transfers", 2)).toEqual([{ key: "other_shop_stock", shopId: 2 }]);
    expect(alsoStopped(NO_OVERRIDES, [set("owner_messages", null, false)])).toEqual([
      { key: "buying_advice", shopId: null },
      { key: "nightly_report", shopId: null },
    ]);
  });

  it("with every till off, everything but charging still works", () => {
    const overrides = [...allTillsOff];
    for (const key of ["waste", "other_shop_stock", "transfers", "scale"] as const) expect(isOn(overrides, key, 1)).toBe(true);
    for (const key of ["invoice_scan", "crate_scan", "manual_items", "day_close", "tomorrow_buying", "buying_advice", "nightly_report"] as const) {
      expect(isOn(overrides, key)).toBe(true);
    }
    expect(paymentMethodsOn(overrides, 1)).toEqual([]);
  });
});

describe("what may be changed", () => {
  it("accepts switching off one, two or all three tills", () => {
    expect(changeProblem(selling, [set("till", 1, false)])).toBeNull();
    expect(changeProblem(selling, [set("till", 1, false), set("till", 2, false), set("till", 3, false)])).toBeNull();
    expect(changeProblem([...selling, off("till", 1), off("till", 2)], [set("till", 3, false)])).toBeNull();
  });

  it("keeps one payment method while the shop's till is on", () => {
    const twoOff = [...selling, off("payment_card", 1), off("payment_bizum", 1)];
    expect(changeProblem(twoOff, [set("payment_cash", 1, false)])).toMatchObject({ code: "LAST_PAYMENT_METHOD" });
    // Another shop is not affected, and with the till off nothing is required.
    expect(changeProblem(twoOff, [set("payment_cash", 2, false)])).toBeNull();
    expect(changeProblem([...twoOff, off("till", 1)], [set("payment_cash", 1, false)])).toBeNull();
    // All three at once is refused too.
    expect(changeProblem(selling, [set("payment_cash", 3, false), set("payment_card", 3, false), set("payment_bizum", 3, false)])).toMatchObject({
      code: "LAST_PAYMENT_METHOD",
    });
  });

  it("keeps a way to weigh while the shop's till is on", () => {
    expect(changeProblem(selling, [set("scale", 1, false)])).toMatchObject({ code: "LAST_WEIGHING_SOURCE" });
    expect(changeProblem([...selling, on("scale_simulator", 1)], [set("scale", 1, false)])).toBeNull();
    expect(changeProblem([...selling, off("till", 1)], [set("scale", 1, false)])).toBeNull();
    // Switching the simulator off again is refused while it is all the shop has.
    expect(changeProblem([...selling, on("scale_simulator", 1), off("scale", 1)], [set("scale_simulator", 1, false)])).toMatchObject({ code: "LAST_WEIGHING_SOURCE" });
  });

  it("switches a payment method and the scale back on with a till that has none", () => {
    const bare = [off("till", 2), off("payment_cash", 2), off("payment_card", 2), off("payment_bizum", 2), off("scale", 2)];
    const turnOn = [set("till", 2, true)];
    expect(changeProblem(bare, turnOn)).toMatchObject({ code: "LAST_PAYMENT_METHOD" });
    const additions = keepOneAdditions(bare, turnOn);
    expect(additions).toEqual([
      { key: "payment_cash", shop_id: 2, enabled: true },
      { key: "scale", shop_id: 2, enabled: true },
    ]);
    expect(changeProblem(bare, [...turnOn, ...additions])).toBeNull();
    expect(keepOneAdditions(NO_OVERRIDES, turnOn)).toEqual([]);
  });

  it("never lets a stored state stop a sale", () => {
    const broken = [...selling, off("payment_cash", 1), off("payment_card", 1), off("payment_bizum", 1), off("scale", 1)];
    expect(paymentMethodsOn(broken, 1)).toEqual(["cash", "card", "bizum"]);
    expect(isOn(broken, "scale", 1)).toBe(true);
    // The safety net never turns on invented weights in a shop.
    expect(isOn(broken, "scale_simulator", 1)).toBe(false);
    // Such a state can still be repaired switch by switch.
    expect(changeProblem(broken, [set("payment_cash", 1, true)])).toBeNull();
  });

  it("refuses locked and misaddressed switches", () => {
    expect(changeProblem(NO_OVERRIDES, [set("sales_sync", null, false)])).toMatchObject({ code: "FEATURE_LOCKED" });
    expect(changeProblem(NO_OVERRIDES, [set("offers", 1, false)])).toMatchObject({ code: "FEATURE_NOT_PER_SHOP" });
    expect(changeProblem(NO_OVERRIDES, [set("waste", null, false)])).toMatchObject({ code: "FEATURE_SHOP_REQUIRED" });
    expect(changeProblem([off("waste", 1)], [{ key: "waste", shop_id: 1, enabled: null }])).toBeNull();
  });

  it("goes back to the default without removing the installation's", () => {
    const demo: FeatureOverride = { key: "scale_simulator", shop_id: null, enabled: true, baseline: true };
    const next = applyChanges([demo, off("waste", 1)], [{ key: "waste", shop_id: 1, enabled: null }, { key: "scale_simulator", shop_id: null, enabled: null }]);
    expect(next).toEqual([demo]);
  });
});

// ---------------------------------------------------------------------------

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const DATA: PosInventoryResponse = {
  products: [{ id: PRODUCT, name: "Tomate", category: "vegetable", current_retail_price_per_kg: 2.99, is_promo: true }] as unknown as Product[],
  inventory: [1, 2, 3].map((shop_id) => ({ shop_id: shop_id as 1 | 2 | 3, product_id: PRODUCT, remaining_grams: 1000 * shop_id, remaining_crates: shop_id })),
  max_ledger_id: 3,
  transfers: [{ id: "22222222-2222-4222-8222-222222222222" }] as unknown as PosInventoryResponse["transfers"],
};
const staff1 = { role: "staff", shopId: 1 } as const;

describe("what a tablet is sent", () => {
  const session = (claims: typeof staff1 | { role: "owner" }) => claims as unknown as Parameters<typeof withholdFromTill>[1];

  it("keeps the catalogue and its own stock with the till off (merma and stock need them)", () => {
    expect(withholdFromTill(DATA, session(staff1), allTillsOff)).toEqual(DATA);
  });

  it("leaves out other shops' stock and transfers when they are off for the tablet's shop", () => {
    const out = withholdFromTill(DATA, session(staff1), [off("other_shop_stock", 1)]);
    expect(out.inventory).toEqual([DATA.inventory[0]]);
    expect(out.transfers).toEqual([]);
    expect(withholdFromTill(DATA, session(staff1), [off("transfers", 1)]).transfers).toEqual([]);
    expect(withholdFromTill(DATA, session(staff1), [off("other_shop_stock", 2)])).toEqual(DATA);
  });

  it("sends the owner everything", () => {
    expect(withholdFromTill(DATA, session({ role: "owner" }), [off("other_shop_stock", 1), off("transfers", 1)])).toEqual(DATA);
  });

  it("keeps showing what was withheld until the till applies the change", () => {
    const state = (rows: typeof DATA.inventory, transfers: typeof DATA.transfers) => ({ inventory: inventoryFromRows(rows), units: unitsFromRows(rows), notCurrent: notCurrentFromRows(rows), transfers });
    const current = state(DATA.inventory.map((r) => ({ ...r, ...(r.shop_id === 2 ? {} : { basis: "none" as const }) })), DATA.transfers);
    // The server sends only shop 1 and no transfers once the switch is off.
    const next = state([{ shop_id: 1, product_id: PRODUCT, remaining_grams: 900, remaining_crates: 0.9 }], []);
    const kept = keepWithheld(current as never, next as never, [off("other_shop_stock", 1)], 1);
    expect([1, 2, 3].map((shop) => stockGrams(kept.inventory, shop as 1 | 2 | 3, PRODUCT))).toEqual([900, 2000, 3000]);
    // Its own stock is current again; of shop 3's nothing was known, and still is not.
    expect([1, 2, 3].map((shop) => shownStockOf(kept, shop as 1 | 2 | 3, PRODUCT).kind)).toEqual(["current", "current", "unknown"]);
    expect(kept.transfers).toEqual(DATA.transfers);
    expect(keepWithheld(current as never, next as never, NO_OVERRIDES, 1)).toEqual(next);
  });

  it("hides offers without touching the stored marks", () => {
    const shown = withoutOffers(DATA.products);
    expect(shown[0].is_promo).toBe(false);
    expect(DATA.products[0].is_promo).toBe(true);
  });
});
