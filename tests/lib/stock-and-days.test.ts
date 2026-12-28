import { describe, expect, it } from "vitest";
import { applyMarkup, grossMarginPercent, markupFromPrice, offerTotal, scaleOfferPrice, trueCost } from "@/lib/money";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { formatQuantity, formatQuantityNumber, UNIT_OF, unitLabel } from "@/lib/quantity";
import { shopDayNote, totalShopDays, type ShopDay } from "@/lib/shop-day";
import { casesText, countedWhen, shownStock, quartersText, soldOut, stockLabel, type StockRow } from "@/lib/stock";
import { OFFER_CASES, RETAIL_CASES, SCALE_OFFER_CASES, TRUE_COST_CASES } from "../fixtures/money-cases";

const ID = "11111111-1111-4111-8111-111111111111";
const TODAY = "2026-12-28";

describe("what a person sees as stock", () => {
  const weighed = (o: Partial<StockRow> = {}) => shownStock({ shop_id: 3, product_id: ID, remaining_grams: 270_000, remaining_crates: 18, ...o } as StockRow);
  const units = (o: Partial<StockRow> = {}) => shownStock({ shop_id: 3, product_id: ID, remaining_units: 36, ...o } as StockRow);
  const counted = { basis: "count" as const, counted_at: "2026-12-27T20:30:00Z" };

  it("shows the stock only when it is current, else the last count and its date, else that nothing is known", () => {
    expect(stockLabel(weighed(), 15_000, TODAY)).toBe("18 cajas (270,000 kg)");
    expect(stockLabel(units(), 12, TODAY)).toBe("3 cajas (36 uds)");
    expect(stockLabel(weighed({ ...counted, counted_grams: 7_500 }), 15_000, TODAY)).toBe("0,5 cajas, contado ayer");
    expect(stockLabel(weighed({ ...counted, counted_grams: 0 }), 15_000, TODAY)).toBe("nada, contado ayer");
    expect(stockLabel(units({ ...counted, counted_units: 29, arrived_since: true }), 12, TODAY)).toBe("29 uds, contado ayer, y ha llegado más");
    expect(stockLabel(weighed({ basis: "none" }), 15_000, TODAY)).toBe("sin datos");
  });

  it("writes a count in quarters as it was tapped, whatever a crate weighs by now", () => {
    expect(stockLabel(weighed({ ...counted, counted_grams: 2_500, counted_quarters: 1 }), 12_000, TODAY)).toBe("¼ caja, contado ayer");
    expect([2, 3, 4, 5, 8, 11].map(quartersText)).toEqual(["½ caja", "¾ caja", "1 caja", "1 ¼ cajas", "2 cajas", "2 ¾ cajas"]);
  });

  it("never passes the most there can be for stock", () => {
    for (const shown of [weighed({ basis: "none" }), weighed({ ...counted, counted_grams: 7_500 })]) expect(JSON.stringify(shown)).not.toContain("270000");
  });

  it("says Agotado for current stock, or for a count of nothing with no arrival since; never for what is not known", () => {
    expect([-500, 0, 99, 100].map((remaining_grams) => soldOut(weighed({ remaining_grams })))).toEqual([true, true, true, false]);
    expect([0, 1].map((remaining_units) => soldOut(units({ remaining_units })))).toEqual([true, false]);
    expect(soldOut(weighed({ ...counted, counted_grams: 0 }))).toBe(true);
    expect(soldOut(weighed({ ...counted, counted_grams: 0, arrived_since: true }))).toBe(false);
    expect(soldOut(weighed({ basis: "none", remaining_grams: 0 }))).toBe(false);
  });

  it("dates a count in Madrid days", () => {
    expect(countedWhen("2026-12-28T06:00:00Z", TODAY)).toBe("contado hoy");
    expect(countedWhen("2026-12-27T23:30:00Z", TODAY)).toBe("contado hoy"); // half past midnight in Madrid
    expect(countedWhen("2026-12-26T20:00:00Z", TODAY)).toBe("contado el 26/12");
    expect([casesText(15_000, 15_000), casesText(22_500, 15_000)]).toEqual(["1,0 caja", "1,5 cajas"]);
  });

  it("writes kilos and units, each in its own way", () => {
    expect([formatQuantity({ amount: 1230, unit: "g" }), formatQuantity({ amount: 1, unit: "unit" }), formatQuantity({ amount: 1234, unit: "unit" })]).toEqual(["1,230 kg", "1 ud", "1.234 uds"]);
    expect([formatQuantityNumber({ amount: 1230, unit: UNIT_OF.weight }), formatQuantityNumber({ amount: 36, unit: UNIT_OF.unit }), unitLabel("unit")]).toEqual(["1,230", "36", "uds"]);
  });
});

describe("adding up shops", () => {
  const shop = (shop_id: number, o: Partial<ShopDay>): ShopDay => ({
    shop_id, day: TODAY, state: "detail", opening: "open", today: false, first_record: "2026-12-01", part_day: false, sells_on: "till", revenue: 0, tickets: 0,
    booking_id: null, covers_from: null, covers_to: null, scale_unused: false, lines: 0, gross_margin_eur: null, margin: null, cost_known_revenue: null, lines_without_cost: 0, ...o,
  });

  it("names the shops a total leaves out, and is not 0 when nothing is known", () => {
    const evening = [
      shop(1, { revenue: 812.4, tickets: 80, gross_margin_eur: 200.1 }),
      shop(2, { state: "missing", revenue: null, tickets: null }),
      shop(3, { state: "total", revenue: 592.4, tickets: null, sells_on: "scale", booking_id: ID }),
    ];
    expect(totalShopDays(evening)).toEqual({ revenue: 1404.8, revenueWithout: [2], tickets: 80, ticketsWithout: [2, 3], grossMargin: 200.1, marginWithout: [2, 3] });
    expect(totalShopDays([evening[1]])).toEqual({ revenue: null, revenueWithout: [2], tickets: null, ticketsWithout: [2], grossMargin: null, marginWithout: [2] });
    expect(totalShopDays([shop(1, { state: "closed", revenue: null, tickets: null }), evening[0]])).toMatchObject({ revenue: 812.4, revenueWithout: [], ticketsWithout: [] });
    expect(totalShopDays([])).toEqual({ revenue: null, revenueWithout: [], tickets: null, ticketsWithout: [], grossMargin: null, marginWithout: [] });
  });

  it("misses a shop whose total stands on a day that is not added up, or cannot be worked out", () => {
    const saturday = shop(3, { day: "2026-12-26", state: "total", revenue: null, tickets: null, booking_id: ID, covers_from: "2026-12-26", covers_to: "2026-12-28" });
    const monday = { ...saturday, day: "2026-12-28", revenue: 1204.8 };
    expect(totalShopDays([shop(1, { revenue: 812.4 }), saturday])).toMatchObject({ revenue: 812.4, revenueWithout: [3] });
    expect(totalShopDays([saturday, monday])).toMatchObject({ revenue: 1204.8, revenueWithout: [] });
    expect(totalShopDays([{ ...monday, revenue: null }])).toMatchObject({ revenue: null, revenueWithout: [3] });
  });

  it("says in words what a day without figures is", () => {
    const note = (state: ShopDay["state"], { today = false, part_day = false, typed = true } = {}) => shopDayNote({ state, today, part_day }, typed);
    expect(note("detail")).toBeNull();
    // Tickets, but not all of them: the figures do not speak for themselves.
    expect(note("detail", { part_day: true })).toBe("faltan ventas: la caja estuvo apagada parte del día");
    expect(note("closed")).toBe("cerrada");
    expect(note("not_yet", { today: true })).toBe("sin ventas todavía");
    expect(note("missing")).toBe("sin datos de ventas");
    expect(note("missing", { today: true })).toBe("total al cerrar");
    // Nobody will type a total: do not promise one.
    expect(note("missing", { today: true, typed: false })).toBe("sin datos de ventas");
    expect(note("total")).toBe("sin datos de ventas por producto");
  });
});

describe("money", () => {
  it.each(TRUE_COST_CASES)("$cost at $iva % costs $expected with tax", ({ cost, iva, expected }) => expect(trueCost(cost, iva)).toBe(expected));
  it.each(RETAIL_CASES)("$cost at $iva % sells at $price with $markup % on top", ({ cost, iva, markup, price }) => {
    expect(applyMarkup(cost, markup, iva)).toBe(price);
    expect(Math.abs((markupFromPrice(cost, price, iva) ?? 0) - markup)).toBeLessThan(1);
  });
  it.each(OFFER_CASES)("$units units cost $total", ({ units, unitPrice, offer, total }) => expect(offerTotal(units, unitPrice, offer)).toBe(total));
  it.each(SCALE_OFFER_CASES)("$offer.units por $offer.price is $price on a scale", ({ offer, price, exact }) => expect(scaleOfferPrice(offer)).toEqual({ price, exact }));

  it("leaves every figure at 4 % as it was before the rates existed", () => {
    expect([applyMarkup(1.35, 35), markupFromPrice(1.35, 1.9), grossMarginPercent(1.35, 1.9)]).toEqual([applyMarkup(1.35, 35, 4), markupFromPrice(1.35, 1.9, 4), grossMarginPercent(1.35, 1.9, 4)]);
    expect(grossMarginPercent(1, 1.5, 21)).toBe(15.87);
  });

  it("adds up a line of either kind as the server does", () => {
    expect(saleItemTotal({ product_id: ID, grams_sold: 1234, price_per_kg: 2.99 })).toBe(3.69);
    expect(saleItemTotal({ product_id: ID, units_sold: 3, unit_price: 1.5, offer_units: 2, offer_price: 2.8 })).toBe(4.3);
    expect(saleItemTotal({ product_id: ID, units_sold: 3, unit_price: 1.5 })).toBe(4.5);
  });
});
