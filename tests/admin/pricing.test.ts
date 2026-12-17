import { describe, expect, it } from "vitest";
import {
  applyPreset,
  formatMarkupInput,
  formatPriceInput,
  initPricing,
  isLowMarkup,
  isPresetActive,
  normalizeMarkupInput,
  normalizePriceInput,
  pricingFromInputs,
  pricingGrossMargin,
  resolvePricing,
  setMarkup,
  setPrice,
  toPublishItem,
  validatePricing,
  withCost,
} from "@/lib/admin/pricing";
import { MAX_MARKUP_PERCENT } from "@/lib/money";
import { uuid } from "./fixtures";

describe("input formatting", () => {
  it("uses a decimal comma and trims markup zeros", () => {
    expect(formatMarkupInput(35)).toBe("35");
    expect(formatMarkupInput(35.5)).toBe("35,5");
    expect(formatMarkupInput(17.65)).toBe("17,65");
    expect(formatMarkupInput(100)).toBe("100");
    expect(formatMarkupInput(0)).toBe("0");
    expect(formatMarkupInput(-12.5)).toBe("-12,5");
    expect(formatPriceInput(2.7)).toBe("2,70");
    expect(formatPriceInput(1.005)).toBe("1,01");
  });
});

describe("initPricing", () => {
  it("defaults to the 35 % markup", () => {
    const s = initPricing(2);
    expect(s).toMatchObject({ cost: 2, markup: 35, price: 2.7, markupInput: "35", priceInput: "2,70", source: "markup" });
  });

  it("keeps a consistent saved pair driven by the markup", () => {
    const s = initPricing(1.2345, { markup: 35, price: 1.67 });
    expect(s).toMatchObject({ markup: 35, price: 1.67, source: "markup" });
  });

  it("treats a hand-set saved price as the source of truth", () => {
    const s = initPricing(2, { markup: 35, price: 2.99 });
    expect(s).toMatchObject({ price: 2.99, markup: 49.5, markupInput: "49,5", source: "price" });
  });
});

describe("markup -> price", () => {
  it("recomputes the price and keeps the raw markup text", () => {
    const s = setMarkup(initPricing(2), "50");
    expect(s).toMatchObject({ markup: 50, price: 3, priceInput: "3,00", markupInput: "50", source: "markup" });
  });

  it("accepts comma decimals without rewriting the field being typed", () => {
    const s = setMarkup(initPricing(2), "35,5");
    expect(s.markup).toBe(35.5);
    expect(s.price).toBe(2.71);
    expect(s.markupInput).toBe("35,5");

    const typing = setMarkup(initPricing(2), "35,");
    expect(typing.markupInput).toBe("35,");
    expect(typing.markup).toBe(35);
  });

  it("rounds half-up exactly like PostgreSQL", () => {
    expect(setMarkup(initPricing(1.1), "35").price).toBe(1.49); // 1.485
    expect(setMarkup(initPricing(1.2345), "35").price).toBe(1.67); // 1.666575
    expect(setMarkup(initPricing(0.85), "35").price).toBe(1.15); // 1.1475
  });

  it("leaves the price alone when the markup is empty, invalid or out of range", () => {
    const base = initPricing(2);
    for (const raw of ["", "abc", "-", "1.2.3"]) {
      const s = setMarkup(base, raw);
      expect(s.markup).toBeNull();
      expect(s.price).toBe(2.7);
      expect(validatePricing(s)).toContain("MARKUP_REQUIRED");
    }
    const huge = setMarkup(base, "1500");
    expect(huge.price).toBe(2.7);
    expect(validatePricing(huge)).toEqual(["MARKUP_OUT_OF_RANGE"]);
    expect(validatePricing(setMarkup(base, "-100"))).toEqual(["MARKUP_OUT_OF_RANGE"]);
  });
});

describe("price -> markup", () => {
  it("recomputes the live markup", () => {
    const s = setPrice(initPricing(2), "2,29");
    expect(s).toMatchObject({ price: 2.29, markup: 14.5, markupInput: "14,5", priceInput: "2,29", source: "price" });
  });

  it("accepts a dot as decimal separator", () => {
    expect(setPrice(initPricing(2), "2.7")).toMatchObject({ price: 2.7, markup: 35, markupInput: "35" });
  });

  it("derives a 2-decimal markup from an awkward cost", () => {
    expect(setPrice(initPricing(1.2345), "1,67").markup).toBe(35.28);
  });

  it("rounds a 3-decimal price to cents but keeps the typed text", () => {
    const s = setPrice(initPricing(2), "2.999");
    expect(s.price).toBe(3);
    expect(s.priceInput).toBe("2.999");
  });

  it("has no markup when the cost is 0", () => {
    const s = setPrice(initPricing(0), "2");
    expect(s.markup).toBeNull();
    expect(s.markupInput).toBe("");
    expect(isLowMarkup(s)).toBe(false);
  });

  it("keeps the last markup while the price field is empty or negative", () => {
    const empty = setPrice(initPricing(2), "");
    expect(empty).toMatchObject({ price: null, markup: 35, markupInput: "35" });
    expect(validatePricing(empty)).toEqual(["PRICE_REQUIRED"]);
    const negative = setPrice(initPricing(2), "-1");
    expect(negative.markup).toBe(35);
    expect(validatePricing(negative)).toEqual(["PRICE_NOT_POSITIVE"]);
  });
});

describe("presets and flags", () => {
  it("applies the quick-tap pills", () => {
    const base = initPricing(3);
    expect(applyPreset(base, 20)).toMatchObject({ markup: 20, price: 3.6, markupInput: "20" });
    expect(applyPreset(base, 50)).toMatchObject({ markup: 50, price: 4.5 });
    expect(isPresetActive(base, 35)).toBe(true);
    expect(isPresetActive(applyPreset(base, 20), 35)).toBe(false);
    expect(isPresetActive(setPrice(base, "4,05"), 35)).toBe(true); // 4.05 / 3 = 1.35
  });

  it("flags markups below 15 % in red", () => {
    expect(isLowMarkup(setMarkup(initPricing(2), "15"))).toBe(false);
    expect(isLowMarkup(setMarkup(initPricing(2), "14,99"))).toBe(true);
    expect(isLowMarkup(setPrice(initPricing(2), "1,50"))).toBe(true); // below cost
    expect(isLowMarkup(setMarkup(initPricing(2), ""))).toBe(false);
  });

  it("computes the gross margin on the selling price", () => {
    expect(pricingGrossMargin(initPricing(2))).toBe(25.93);
    expect(pricingGrossMargin(setPrice(initPricing(2), ""))).toBeNull();
  });
});

describe("withCost", () => {
  it("keeps the markup when the markup drives", () => {
    expect(withCost(initPricing(2), 3)).toMatchObject({ cost: 3, markup: 35, price: 4.05, priceInput: "4,05" });
  });
  it("keeps the price when the price drives", () => {
    expect(withCost(setPrice(initPricing(2), "3"), 2.5)).toMatchObject({ cost: 2.5, price: 3, markup: 20, markupInput: "20" });
  });
  it("is a no-op for the same cost and treats invalid costs as 0", () => {
    const s = initPricing(2);
    expect(withCost(s, 2)).toBe(s);
    expect(withCost(s, Number.NaN).cost).toBe(0);
  });
});

describe("normalize on blur", () => {
  it("canonicalises parseable text only", () => {
    expect(normalizeMarkupInput(setMarkup(initPricing(2), "35,")).markupInput).toBe("35");
    expect(normalizePriceInput(setPrice(initPricing(2), "2.7")).priceInput).toBe("2,70");
    const bad = setPrice(initPricing(2), "x");
    expect(normalizePriceInput(bad)).toBe(bad);
  });
});

describe("pricingFromInputs", () => {
  it("reproduces the state of every transition", () => {
    const states = [
      initPricing(2),
      setMarkup(initPricing(2), "35,5"),
      setPrice(initPricing(1.2345), "1,67"),
      setMarkup(initPricing(2), "abc"),
      setPrice(initPricing(0), "2"),
      setMarkup(initPricing(2), "1500"),
    ];
    for (const s of states) expect(pricingFromInputs(s.cost, s.markupInput, s.priceInput, s.source)).toEqual(s);
  });
});

describe("toPublishItem / resolvePricing", () => {
  const id = uuid();

  it("publishes the price as source of truth with the visible markup", () => {
    const r = toPublishItem(id, setPrice(initPricing(2), "2,29"), true);
    expect(r).toEqual({ ok: true, item: { invoice_line_id: id, markup_percent: 14.5, final_retail_price_per_kg: 2.29, is_promo: true } });
  });

  it("blocks a price of 0 and prices above the maximum", () => {
    expect(toPublishItem(id, setPrice(initPricing(2), "0"), false)).toEqual({ ok: false, issues: ["PRICE_NOT_POSITIVE"] });
    expect(toPublishItem(id, setPrice(initPricing(2), "1000"), false)).toEqual({ ok: false, issues: ["PRICE_TOO_HIGH"] });
    expect(toPublishItem(id, setMarkup(initPricing(0), "35"), false)).toEqual({ ok: false, issues: ["PRICE_NOT_POSITIVE"] });
  });

  it("clamps the markup to the numeric(5,2) range", () => {
    const r = resolvePricing(setPrice(initPricing(0.1), "2"));
    expect(r).toEqual({ ok: true, markup_percent: MAX_MARKUP_PERCENT, final_retail_price_per_kg: 2 }); // real markup 1900 %
    expect(resolvePricing(setPrice(initPricing(0), "2"))).toMatchObject({ ok: true, markup_percent: MAX_MARKUP_PERCENT });
    expect(resolvePricing(setPrice(initPricing(999), "0,01"))).toMatchObject({ ok: true, markup_percent: -99.99 });
  });

  it("rejects a malformed invoice line id", () => {
    expect(toPublishItem("not-a-uuid", initPricing(2), false)).toEqual({ ok: false, issues: ["INVALID_LINE"] });
  });
});
