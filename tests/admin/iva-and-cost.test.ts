import { describe, expect, it } from "vitest";
import { resolveDraft, toDraftEdit } from "@/lib/admin/drafts";
import { beforeSentence, changeWords, costChange, costSum, isCostJump, milli } from "@/lib/admin/last-purchase";
import { applyPreset, initPricing, isLowMarkup, setPrice, toPublishItem, validatePricing, withIva } from "@/lib/admin/pricing";
import { categoryRate, draftRate, rateQuestion } from "@/lib/admin/rates";
import { applyMarkup, trueCost } from "@/lib/money";
import { makeDraft, uuid } from "./fixtures";

/** CDN.md section 6, the money rules of C and D: rates, the sum, and the price a row starts with. */

describe("the rate (C1, C4)", () => {
  it("works out 1,00 at each rate", () => {
    expect([4, 10, 21].map((iva) => trueCost(1, iva as 4))).toEqual([1.045, 1.114, 1.262]);
    expect([4, 10, 21].map((iva) => initPricing(1, iva as 4).price)).toEqual([1.41, 1.5, 1.7]);
  });

  it("keeps a margin and moves the price, or keeps a price and moves the margin", () => {
    expect(withIva(initPricing(1, 4), 21)).toMatchObject({ markup: 35, price: 1.7 });
    const typed = setPrice(initPricing(1, 4), "1,41");
    expect(typed.markup).toBe(34.93);
    const after = withIva(typed, 21);
    expect(after).toMatchObject({ price: 1.41, markup: 11.73 });
    expect(isLowMarkup(after)).toBe(true);
  });

  it("has no price while nobody has said the rate, and never takes 4 %", () => {
    const unknown = initPricing(1, null);
    expect(unknown).toMatchObject({ price: null, priceInput: "" });
    expect(validatePricing(unknown)).toEqual(["IVA_MISSING"]);
    expect(applyPreset(unknown, 50).price).toBeNull();
    expect(toPublishItem(uuid(), unknown, false)).toEqual({ ok: false, issues: ["IVA_MISSING"] });
    expect(withIva(unknown, 21)).toMatchObject({ price: 1.7, markup: 35 });
  });

  it("publishes the rate on the screen", () => {
    expect(toPublishItem(uuid(), initPricing(1, 10), false)).toMatchObject({ item: { iva_percent: 10, final_retail_price_per_kg: 1.5 } });
  });
});

describe("the question about the rate (C3, C5, C6, C11)", () => {
  const known = { iva_percent: 4 as const, iva_printed: null, product_iva: 4 as const, invoice_source: "ai" };

  it("asks nothing about a fruit invoice without an IVA column", () => {
    expect(rateQuestion(known)).toBeNull();
    expect(rateQuestion({ ...known, iva_printed: 0 })).toBeNull();
    expect(rateQuestion({ ...known, iva_printed: 4 })).toBeNull();
    expect([categoryRate("Fruta"), categoryRate("Verdura"), categoryRate("Hortaliza"), categoryRate("Frutos Secos"), categoryRate("Otros"), categoryRate("Envasados")]).toEqual([4, 4, 4, null, null, null]);
  });

  it("asks when the paper says another rate, with the paper's selected", () => {
    expect(rateQuestion({ ...known, iva_percent: 10, iva_printed: 10 })).toEqual({ text: "La factura dice IVA 10 %. Hasta ahora, 4 %.", selected: 10 });
    expect(rateQuestion({ ...known, iva_printed: 5 })).toEqual({ text: "La factura dice 5 %. ¿Qué IVA lleva?", selected: 4 });
  });

  it("asks about a new product outside fruit and vegetables with nothing selected", () => {
    const cola = { iva_percent: null, iva_printed: null, product_iva: null, invoice_source: "ai" };
    expect(rateQuestion(cola)).toEqual({ text: "Producto nuevo: ¿qué IVA lleva?", selected: null });
    expect(rateQuestion({ ...cola, iva_percent: 21, iva_printed: 21 })).toBeNull();
    expect(rateQuestion({ ...cola, iva_printed: 5 })).toEqual({ text: "La factura dice 5 %. ¿Qué IVA lleva?", selected: null });
  });

  it("prices a product known at 21 % at 21 % when nothing is printed", () => {
    const line = makeDraft({ cost_per_kg: 1, iva_percent: 4, product_iva: 21, final_retail_price_per_kg: 1.41, product_is_active: false });
    expect(draftRate(line)).toBe(21);
    expect(rateQuestion(line)).toBeNull();
    expect(resolveDraft(line, undefined, true).pricing).toMatchObject({ price: 1.7, markup: 35 });
  });
});

describe("the price a row starts with (DECISIONS 40, 53)", () => {
  // Kiwi: 2,17 -> 2,56, on sale at 3,65. Almendra: 8,37 at 10 %, on sale at 12,85.
  const kiwi = makeDraft({ product_name: "Kiwi", cost_per_kg: 2.56, product_current_price_per_kg: 3.65, product_is_promo: true });
  const almond = makeDraft({ product_name: "Almendra", cost_per_kg: 8.37, iva_percent: 10, iva_printed: 10, product_iva: 10, product_current_price_per_kg: 12.85 });

  it("keeps the price of what is on sale, with its OFERTA mark, and the margin follows", () => {
    expect(resolveDraft(kiwi, undefined, true)).toMatchObject({ isPromo: true, pricing: { price: 3.65, markup: 36.44, source: "price" } });
    expect(resolveDraft(almond, undefined, true).pricing).toMatchObject({ price: 12.85, markup: 37.81 });
  });

  it("has 35 % one tap away, and proposes it for new products and with the switch off", () => {
    expect(applyPreset(resolveDraft(kiwi, undefined, true).pricing, 35).price).toBe(3.61);
    expect(resolveDraft(kiwi, undefined, false).pricing).toMatchObject({ price: 3.61, markup: 35 });
    expect(resolveDraft({ ...kiwi, product_is_active: false }, undefined, true).pricing.price).toBe(3.61);
  });

  it("leaves what was typed before, and what was typed into the manual form", () => {
    const edit = toDraftEdit(setPrice(initPricing(2.56, 4), "3,89"), false, 1);
    expect(resolveDraft(kiwi, edit, true).pricing.price).toBe(3.89);
    expect(resolveDraft({ ...kiwi, invoice_source: "manual", final_retail_price_per_kg: 3.4 }, undefined, true).pricing.price).toBe(3.4);
  });

  it("moves the margin of a kept price when the rate changes", () => {
    const edit = toDraftEdit(resolveDraft(kiwi, undefined, true).pricing, true, 1, 10);
    expect(resolveDraft(kiwi, edit, true).pricing).toMatchObject({ iva: 10, price: 3.65, markup: 27.99 });
  });
});

describe("the last cost (D1)", () => {
  it("says how it moved and marks 10 % or more", () => {
    const got = [
      [1.59, 1.4], [1.094, 1], [1.095, 1], [0.93, 1], [1.004, 1], [1.18, 1], [0.9, 1],
    ].map(([now, last]) => [changeWords(costChange(now, last)), isCostJump(costChange(now, last))]);
    expect(got).toEqual([
      ["sube 14 %", true], ["sube 9 %", false], ["sube 10 %", true], ["baja 7 %", false], [null, false], ["sube 18 %", true], ["baja 10 %", true],
    ]);
    expect([costChange(1, null), costChange(1, 0)]).toEqual([null, null]);
  });

  it("names the day, another supplier and another year", () => {
    const line = { supplier_name: "Frutas Ebro SL", invoice_date: "2026-12-26" };
    const last = { cost_per_kg: 1.4, supplier_name: "Frutas Ebro SL", invoice_date: "2026-12-24" };
    expect(beforeSentence(last, line)).toBe("Antes, 1,40 el 24 de diciembre.");
    expect(beforeSentence({ ...last, supplier_name: "Huertas Ficticias", invoice_date: "2025-07-03" }, line)).toBe("Antes, 1,40 el 3 de julio de 2025, otro proveedor.");
  });
});

describe("the sum of a product", () => {
  const shown = (cost: number, price: number | null) => {
    const s = costSum(cost, 4, price);
    return [s.invoice, s.tax, s.cost, s.gain, s.price].map((v) => (v === null ? null : milli(v)));
  };

  it("shows three decimals that add up", () => {
    expect(shown(2.56, 3.65)).toEqual(["2,560", "0,115", "2,675", "0,975", "3,650"]);
    expect(costSum(1, 21, 1.7)).toEqual({ invoice: 1000, tax: 262, cost: 1262, gain: 438, price: 1700 });
    expect(shown(0.9525, null).slice(0, 3)).toEqual(["0,953", "0,042", "0,995"]);
  });

  it("adds up for any cost and rate", () => {
    let seed = 7;
    for (let i = 0; i < 5000; i++) {
      seed = (seed * 48271) % 2147483647;
      const cost = (seed % 500000) / 10_000;
      for (const iva of [4, 10, 21] as const) {
        const s = costSum(cost, iva, applyMarkup(cost, 35, iva));
        expect(s.invoice + s.tax).toBe(s.cost);
        expect(s.cost + (s.gain ?? 0)).toBe(s.price);
      }
    }
  });
});
