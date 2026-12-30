import { describe, expect, it } from "vitest";
import type { OtherPriceDifference } from "@/lib/closing/types";
import { reviewItems } from "@/lib/day-close/review";
import { buildDayClose } from "@/lib/day-close/build";
import { normalizeShops } from "@/lib/shops";
import { A, raw, view } from "../support/day-close-view";

/** K3: a line of the shop's scale charged away from the published price, explained by a price from before. */

const plain = (text: string) => text.replace(/\u00a0/g, " ");
const scale = (over: Partial<OtherPriceDifference>): OtherPriceDifference => ({
  source: "scale", shop_id: 1, product_id: A, grams: 12_400, units: null, amount: 24.18, list_amount: 26.66, difference: -2.48,
  old_prices: [{ price: 1.95, offer_units: null, offer_price: null, amount: 24.18 }], ...over,
});
const items = (differences: OtherPriceDifference[], options: { priceMismatches?: boolean } = {}) =>
  reviewItems(buildDayClose("2027-02-01", normalizeShops([{ id: 1, name: "Delicias" }]), raw({ other_price_differences: differences }), options))
    .filter((i) => i.kind === "off_list")
    .map((i) => ({ ...i, reason: plain(i.reason) }));

describe("old prices in Cierre", () => {
  it("the money of the price before: the scale still had it", () => {
    expect(items([scale({})])).toEqual([expect.objectContaining({ title: "Limón, Delicias", reason: "Se vendió al precio de antes, 1,95 €/kg: 12,400 kg por 24,18 €. Al publicado serían 26,66 €.", amount: { cents: -248 } })]);
  });

  it("a day's lines are rounded ticket by ticket: a few cents still are that price", () => {
    expect(items([scale({ amount: 24.21, difference: -2.45 })])[0].reason).toMatch(/^Se vendió al precio de antes, 1,95/);
  });

  it("between the two: part of it", () => {
    expect(items([scale({ amount: 25.4, difference: -1.26 })])[0].reason).toBe("Una parte pudo venderse al precio de antes, 1,95 €/kg: 12,400 kg por 25,40 €. Al publicado serían 26,66 €.");
  });

  it("no price of before comes to it: only what it is", () => {
    for (const d of [scale({ amount: 20, difference: -6.66 }), scale({ old_prices: [] })]) {
      expect(items([d])[0].reason).toMatch(/^12,400 kg por .*€\. Al precio publicado serían 26,66 €\.$/);
    }
  });

  it("goods by unit, with the offer of that price", () => {
    const d = scale({ grams: null, units: 3, amount: 4.3, list_amount: 4, difference: 0.3, old_prices: [{ price: 1.5, offer_units: 2, offer_price: 2.8, amount: 4.3 }] });
    expect(items([d])[0].reason).toBe("Se vendió al precio de antes, 1,50 € la unidad con la oferta 2 por 2,80: 3 unidades por 4,30 €. Al publicado serían 4,00 €.");
  });

  it("the same price with and without its offer: the sentence says which", () => {
    const old = [
      { price: 1.5, offer_units: 2, offer_price: 2.8, amount: 4.3 },
      { price: 1.5, offer_units: null, offer_price: null, amount: 4.5 },
    ];
    const units = { grams: null, units: 3, list_amount: 4, old_prices: old };
    expect(items([scale({ ...units, amount: 4.3, difference: 0.3 })])[0].reason).toContain("1,50 € la unidad con la oferta 2 por 2,80:");
    expect(items([scale({ ...units, amount: 4.5, difference: 0.5 })])[0].reason).toContain("1,50 € la unidad sin oferta:");
  });

  it("where the offer changes nothing in the money, it is not named", () => {
    const old = [
      { price: 1.5, offer_units: 2, offer_price: 2.8, amount: 1.5 },
      { price: 1.5, offer_units: null, offer_price: null, amount: 1.5 },
    ];
    expect(items([scale({ grams: null, units: 1, amount: 1.5, list_amount: 1.35, difference: 0.15, old_prices: old })])[0].reason).toContain("1,50 € la unidad: 1 unidad por 1,50 €.");
  });

  it("of several before, the one that fits best; lines of the till and the switch off say nothing here", () => {
    const old = [{ price: 2.0, offer_units: null, offer_price: null, amount: 24.8 }, { price: 1.95, offer_units: null, offer_price: null, amount: 24.18 }];
    expect(items([scale({ old_prices: old })])[0].reason).toContain("1,95 €/kg");
    expect(items([scale({ source: "till", old_prices: null })])).toEqual([]);
    expect(items([scale({})], { priceMismatches: false })).toEqual([]);
    expect(reviewItems(view()).filter((i) => i.kind === "off_list")).toEqual([]);
  });
});
