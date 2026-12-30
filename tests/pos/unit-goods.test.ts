import { describe, expect, it } from "vitest";
import { productsFor, rankPopular, saleTabsFor } from "@/components/pos/sale-tabs";
import { RecordSaleRequestSchema, type Product } from "@/lib/contracts";
import { lineOfferText, offerSign } from "@/lib/offer-text";
import { EMPTY_TICKET, isUnitLine, MAX_LINE_UNITS, ticketReducer, ticketTotal, toRecordSaleRequest, type TicketState } from "@/lib/pos/ticket";
import { tillProducts, withoutOffers } from "@/lib/features/till";
import { unitWasteText } from "@/lib/pos/waste-entry";
import { inventoryKey } from "@/lib/pos/catalog";
import { casesOf, unitLevel } from "@/lib/pos/unit-stock";

const COLA = "11111111-1111-4111-8111-111111111111";
const BEANS = "22222222-2222-4222-8222-222222222222";
const offer = { units: 2, price: 2.8 };

const product = (id: string, name: string, over: Partial<Product> = {}): Product => ({
  id,
  name,
  category_bracket: "Envasados",
  image_url: null,
  default_crate_weight_grams: 1000,
  current_retail_price_per_kg: 0,
  is_promo: false,
  is_active: true,
  updated_at: "2026-12-29T08:00:00Z",
  sold_by: "unit",
  units_per_case: 12,
  unit_price: 1.5,
  offer_units: null,
  offer_price: null,
  min_units: 6,
  ...over,
});
const tomato = product("33333333-3333-4333-8333-333333333333", "Tomate", { category_bracket: "Hortaliza", sold_by: undefined, unit_price: null, current_retail_price_per_kg: 2.39 });

const tap = (state: TicketState, id: string, terms = { unit_price: 1.5, offer: offer as typeof offer | null }, product_id = COLA) =>
  ticketReducer(state, { type: "addUnit", line: { line_id: id, product_id, name: "Cola", ...terms } });

describe("the sentences of an offer", () => {
  it("says what 1, 2, 3, 4 and 5 units cost", () => {
    expect(offerSign(offer)).toBe("2 por 2,80 €");
    expect([1, 2, 3, 4, 5].map((n) => lineOfferText(n, 1.5, offer))).toEqual([
      "a 1,50 €/ud",
      "2 por 2,80 €",
      "2 por 2,80 € + 1 a 1,50 €",
      "2 × (2 por 2,80 €)",
      "2 × (2 por 2,80 €) + 1 a 1,50 €",
    ]);
    expect(lineOfferText(3, 1.5, null)).toBe("a 1,50 €/ud");
  });
});

describe("unit lines on the ticket", () => {
  it("counts taps on one line, and the offer is worked out on the whole of it", () => {
    let s = EMPTY_TICKET;
    const totals = ["a", "b", "c", "d", "e"].map((id) => (s = tap(s, id), ticketTotal(s.lines)));
    expect(totals).toEqual([1.5, 2.8, 4.3, 5.6, 7.1]);
    expect(s.lines).toHaveLength(1);
  });

  it("is taken back unit by unit and goes with the last one", () => {
    let s = tap(tap(tap(EMPTY_TICKET, "a"), "b"), "c");
    for (const total of [2.8, 1.5]) {
      s = ticketReducer(s, { type: "lessUnit", lineId: "a" });
      expect(ticketTotal(s.lines)).toBe(total);
    }
    expect(ticketReducer(s, { type: "lessUnit", lineId: "a" })).toEqual(EMPTY_TICKET);
  });

  it("keeps the units already there at their price when the price changes mid-ticket", () => {
    let s = tap(EMPTY_TICKET, "a", { unit_price: 1.5, offer: null });
    s = tap(s, "b", { unit_price: 1.6, offer: null });
    expect(s.lines.map((l) => l.line_total)).toEqual([1.5, 1.6]);
    expect(ticketTotal(s.lines)).toBe(3.1);
  });

  it("keeps two offers apart in one ticket", () => {
    let s = tap(tap(EMPTY_TICKET, "a"), "b");
    for (const id of ["c", "d", "e"]) s = tap(s, id, { unit_price: 1.95, offer: { units: 3, price: 5.5 } }, BEANS);
    expect(s.lines.map((l) => l.line_total)).toEqual([2.8, 5.5]);
    expect(ticketTotal(s.lines)).toBe(8.3);
  });

  it("stops at the most a line may hold", () => {
    let s: TicketState = { lines: [{ line_id: "a", product_id: COLA, name: "Cola", units: MAX_LINE_UNITS, unit_price: 1.5, offer: null, line_total: 1500 }] };
    s = tap(s, "b", { unit_price: 1.5, offer: null });
    expect(s.lines).toHaveLength(1);
  });

  it("charges by quantity: a unit tapped while the sale was stored stays", () => {
    let s = tap(tap(EMPTY_TICKET, "a"), "b");
    const charged = s.lines;
    s = tap(s, "c");
    s = ticketReducer(s, { type: "charged", lines: charged });
    expect(s.lines.map((l) => (isUnitLine(l) ? [l.units, l.line_total] : null))).toEqual([[1, 1.5]]);
  });

  it("travels with the offer it was charged with", () => {
    let s = tap(tap(EMPTY_TICKET, "a"), "b");
    s = ticketReducer(s, { type: "add", line: { line_id: "w", product_id: tomato.id, name: "Tomate", grams: 1050, price_per_kg: 2.39 } });
    s = tap(s, "x", { unit_price: 1.15, offer: null }, BEANS);
    const request = toRecordSaleRequest({ lines: s.lines, shopId: 1, paymentMethod: "card", saleId: COLA, soldAt: "2026-12-29T09:00:00.000Z" });
    expect(RecordSaleRequestSchema.parse(request).items).toEqual([
      { product_id: COLA, units_sold: 2, unit_price: 1.5, offer_units: 2, offer_price: 2.8 },
      { product_id: tomato.id, grams_sold: 1050, price_per_kg: 2.39 },
      { product_id: BEANS, units_sold: 1, unit_price: 1.15 },
    ]);
  });
});

describe("the till's list with packaged goods", () => {
  const cola = product(COLA, "Cola", { offer_units: 2, offer_price: 2.8 });
  const beans = product(BEANS, "Judías");

  it("has no packaged goods and no tab while the switch is off", () => {
    expect(tillProducts([cola, tomato], false, true)).toEqual([tomato]);
    expect(saleTabsFor([tomato], true).map((t) => t.label)).not.toContain("Envasados");
  });

  it("puts the tab between Secos y otros and Ofertas", () => {
    expect(saleTabsFor([cola, tomato], true).map((t) => t.label)).toEqual(["Más vendidos", "Fruta", "Verdura", "Hortaliza", "Secos y otros", "Envasados", "Ofertas", "Todo"]);
    expect(saleTabsFor([cola], false).map((t) => t.label)).not.toContain("Ofertas");
  });

  it("lists an offer under Ofertas, and not with offers off", () => {
    expect(productsFor("Ofertas", [cola, beans, tomato], []).map((p) => p.name)).toEqual(["Cola"]);
    const plain = tillProducts([cola, beans], true, false);
    expect(productsFor("Ofertas", plain, [])).toEqual([]);
    expect(withoutOffers([cola])[0]).toMatchObject({ offer_units: null, offer_price: null });
    expect(productsFor("Envasados", [cola, tomato], []).map((p) => p.name)).toEqual(["Cola"]);
  });

  it("fills 'Más vendidos' of a new shop with weighed goods first: units are never compared with grams", () => {
    const units = { [inventoryKey(1, COLA)]: 36 };
    expect(rankPopular([], [cola, tomato], { [inventoryKey(1, tomato.id)]: 12_000 }, 1)).toEqual([tomato.id, COLA]);
    expect(units).toBeDefined();
    expect(rankPopular(Array(40).fill(COLA), [cola, tomato], {}, 1)).toEqual([COLA, tomato.id]);
  });
});

describe("units in waste and stock", () => {
  it("says a case when it is one", () => {
    expect(unitWasteText(1, 12)).toBe("1 unidad");
    expect(unitWasteText(5, 12)).toBe("5 unidades");
    expect(unitWasteText(12, 12)).toBe("12 unidades (1 caja)");
    expect(unitWasteText(24, 12)).toBe("24 unidades (2 cajas)");
  });

  it("is low at the minimum, or under one case where there is none; never in grams", () => {
    expect([0, 5, 6, 7].map((n) => unitLevel(n, { min_units: 6, units_per_case: 12 }))).toEqual(["out", "low", "low", "ok"]);
    expect([11, 12].map((n) => unitLevel(n, { min_units: null, units_per_case: 12 }))).toEqual(["low", "ok"]);
    expect(casesOf(36, 12)).toBe(3);
    expect(casesOf(5, 12)).toBe(0.4);
  });
});
