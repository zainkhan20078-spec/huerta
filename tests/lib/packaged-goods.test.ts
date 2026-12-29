import { describe, expect, it } from "vitest";
import { DraftSoldByInputSchema, ManualUnitItemInputSchema, PublishDraftsInputSchema, PublishUnitItemSchema } from "@/lib/contracts";
import { defaultOf, isOn, switchValue, type FeatureOverride } from "@/lib/features/resolve";
import { countQuestion, wasteQuestion } from "@/lib/closing/questions";
import { offerSaves, scaleAmountRange } from "@/lib/money";
import { applyLedgerToCatalog, catalogFromSnapshot, inventoryKey, shownStockOf, stockRowOf } from "@/lib/pos/catalog";
import { LedgerEventSchema } from "@/lib/pos/schemas";
import { stockLabel } from "@/lib/stock";
import { rpcAppError } from "@/lib/supabase/rpc-errors";

/** What the screens of packaged goods share with the base: sums, payloads, the till's state, the switch, the words of an error. */
const COLA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("offers", () => {
  it("one that saves nothing is none", () => {
    expect([offerSaves(1.5, { units: 2, price: 2.99 }), offerSaves(1.5, { units: 2, price: 3 }), offerSaves(1.35, { units: 2, price: 2.7 }), offerSaves(0.07, { units: 3, price: 0.2 })]).toEqual([true, false, false, true]);
  });

  it("on a scale 10 colas come to between 14,00 and 15,00 €; one alone is never at the offer, nor one of under a cent", () => {
    const offer = { units: 2, price: 2.8 };
    expect([scaleAmountRange(10, 1.5, offer), scaleAmountRange(1, 1.5, offer), scaleAmountRange(10, 1.5, null)]).toEqual([{ low: 14, high: 15 }, { low: 1.5, high: 1.5 }, { low: 15, high: 15 }]);
    // Rounded down, as it is keyed in: 1,37 each.
    expect(scaleAmountRange(3, 1.5, { units: 2, price: 2.75 })).toEqual({ low: 4.11, high: 4.5 });
    expect(scaleAmountRange(100, 0.02, { units: 100, price: 0.99 })).toEqual({ low: 2, high: 2 });
  });
});

describe("payloads", () => {
  const item = { invoice_line_id: LINE, markup_percent: 35, final_unit_price: 1.5, is_promo: false };
  it("publishing takes both kinds, and an offer whole, none or not touched", () => {
    const { items } = PublishDraftsInputSchema.parse({ items: [{ invoice_line_id: LINE, markup_percent: 35, final_retail_price_per_kg: 2, is_promo: false }, { ...item, units_per_case: 12, offer_units: 2, offer_price: 2.8, min_units: 6 }] });
    expect(items[1]).toEqual({ ...item, units_per_case: 12, offer_units: 2, offer_price: 2.8, min_units: 6 });
    expect([{}, { offer_units: null, offer_price: null }, { offer_units: 2 }, { offer_units: 2, offer_price: null }, { final_unit_price: 0 }].map((o) => PublishUnitItemSchema.safeParse({ ...item, ...o }).success)).toEqual([true, true, false, false, false]);
    // What is left out must not arrive as null, which would take the offer away.
    expect(PublishUnitItemSchema.parse(item)).toStrictEqual(item);
  });

  it("by hand and a draft turned: a case and a weight never together", () => {
    const manual = { sold_by: "unit", product_name: "Miel 500 g", units_per_case: 6, cost_per_case: 22.2, crates_by_shop: { 1: 1, 2: 0, 3: 0 }, markup_percent: 35, final_unit_price: 5.95, is_promo: false, supplier_name: null };
    expect(ManualUnitItemInputSchema.safeParse(manual).success).toBe(true);
    expect(ManualUnitItemInputSchema.safeParse({ ...manual, units_per_case: 0 }).success).toBe(false);
    expect(DraftSoldByInputSchema.safeParse({ sold_by: "weight", invoice_line_id: LINE, units_per_case: 12 }).success).toBe(false);
    expect(DraftSoldByInputSchema.safeParse({ sold_by: "weight", invoice_line_id: LINE, total_weight_grams: 5000, category_bracket: "Envasados" }).success).toBe(false);
  });
});

describe("the till's state", () => {
  const snapshot = { products: [], transfers: [], max_ledger_id: 100, inventory: [{ shop_id: 1 as const, product_id: COLA, remaining_units: 36 }, { shop_id: 3 as const, product_id: COLA, remaining_units: 9, basis: "count" as const, counted_at: "2026-12-28T20:00:00Z", counted_units: 12 }] };

  it("keeps units beside grams, live rows included, and says when they are not known", () => {
    let state = catalogFromSnapshot(snapshot);
    const sold = LedgerEventSchema.parse({ id: "101", shop_id: 1, product_id: COLA, grams_delta: null, units_delta: -3 });
    state = applyLedgerToCatalog(applyLedgerToCatalog(state, sold), sold);
    expect([state.units[inventoryKey(1, COLA)], state.inventory]).toEqual([33, {}]);
    expect(stockLabel(shownStockOf(state, 1, COLA), 12)).toBe("2,8 cajas (33 uds)");
    expect(stockLabel(shownStockOf(state, 3, COLA), 12, "2026-12-29")).toBe("12 uds, contado ayer");
    // Replayed onto the next snapshot, if that is older.
    expect(catalogFromSnapshot(snapshot, state.recentEvents).units[inventoryKey(1, COLA)]).toBe(33);
  });

  it("asks «¿Seguro?» in units as in grams, with a case for a crate", () => {
    const state = catalogFromSnapshot({ ...snapshot, inventory: [{ shop_id: 1, product_id: COLA, remaining_units: 5 }] });
    const row = stockRowOf(state, 1, COLA);
    expect([wasteQuestion(11, { row, caseSize: 12 }), wasteQuestion(12, { row, caseSize: 12 })?.question]).toEqual([null, "over_stock"]);
    const counted = stockRowOf(catalogFromSnapshot(snapshot), 1, COLA);
    expect([5, 30].map((n) => countQuestion(n, { row: counted, caseSize: 12, countedBefore: true, tillOn: true })?.question ?? null)).toEqual(["far_off", null]);
  });

  it("a row says grams or units, never both or neither", () => {
    const row = { id: 1, shop_id: 1, product_id: COLA };
    expect([{ grams_delta: -5 }, { grams_delta: -5, units_delta: null }, { grams_delta: null, units_delta: -1 }, { grams_delta: null }, { grams_delta: -5, units_delta: -1 }].map((o) => LedgerEventSchema.safeParse({ ...row, ...o }).success)).toEqual([true, true, true, false, false]);
  });
});

it("«Envasados por unidades» starts on where some shop has its till on, until he chooses; unfinished, it is off all the same (DB56)", () => {
  const till = (shop_id: number, enabled = true): FeatureOverride => ({ key: "till", shop_id, enabled });
  const goods = (enabled: boolean, baseline = false): FeatureOverride => ({ key: "packaged_goods", shop_id: null, enabled, baseline });
  const states = [[], [till(3)], [till(1, false), till(2, false)], [goods(true)], [till(1), goods(false)], [till(1), goods(false, true)], [{ ...till(2), baseline: true }]];
  expect(states.map((o) => switchValue(o, "packaged_goods", null))).toEqual([false, true, false, true, false, false, true]);
  expect([defaultOf([till(1), goods(false)], "packaged_goods"), isOn([till(1)], "packaged_goods")]).toEqual([true, false]);
});

it("says in units what a shop does not have, and which sum of the scale's paper fails", () => {
  const short = rpcAppError("TRANSFER_EXCEEDS_STOCK", JSON.stringify({ shop: "Tienda 2", product: "Cola", available_units: 5, requested_units: 12, units_per_case: 12 }));
  expect(short.message).toBe("Tienda 2 solo tiene 5 uds de Cola y se piden 12.");
  expect(rpcAppError("SCALE_TOTALS_MISMATCH", '{"scale_no": 1, "what": "articles"}').message).toBe("No coincide con el papel de la balanza 1: faltan o sobran artículos. No se ha guardado nada.");
});
