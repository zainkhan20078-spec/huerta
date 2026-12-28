import { describe, expect, it } from "vitest";
import {
  buildManualItemInput,
  fieldErrorsFromIssues,
  initialManualItemForm,
  ManualItemFormSchema,
  setManualCost,
  toCreateManualItemPayload,
  type ManualItemForm,
} from "@/lib/admin/manual-item";
import { applyPreset, setPrice } from "@/lib/admin/pricing";

function filledForm(patch: Partial<ManualItemForm> = {}): ManualItemForm {
  const base = setManualCost({ ...initialManualItemForm(), productName: "  Uva Blanca  ", category: "Fruta", totalWeightInput: "50,5", crates: { 1: 2, 2: 0, 3: 3 } }, "2,40");
  return { ...base, ...patch };
}

describe("manual item form", () => {
  it("re-syncs the price when the cost is typed (markup drives by default)", () => {
    const form = setManualCost(initialManualItemForm(), "2");
    expect(form.pricing).toMatchObject({ cost: 2, markup: 35, price: 2.82 });
    expect(setManualCost(form, "abc").pricing.cost).toBe(0);
  });

  it("builds a validated input from a complete form", () => {
    const res = buildManualItemInput(filledForm({ supplierName: " Mercazaragoza ", isPromo: true }));
    expect(res).toEqual({
      ok: true,
      input: {
        product_name: "Uva Blanca",
        category_bracket: "Fruta",
        cost_per_kg: 2.4,
        total_weight_kg: 50.5,
        crate_weight_kg: null,
        crates_by_shop: { "1": 2, "2": 0, "3": 3 },
        markup_percent: 35,
        final_retail_price_per_kg: 3.39,
        is_promo: true,
        supplier_name: "Mercazaragoza",
      },
    });
  });

  it("uses the price typed by the owner as the source of truth", () => {
    const form = filledForm();
    const res = buildManualItemInput({ ...form, pricing: setPrice(form.pricing, "3") });
    expect(res.ok && res.input).toMatchObject({ final_retail_price_per_kg: 3, markup_percent: 19.62 });
  });

  it("returns Spanish per-field errors", () => {
    const res = buildManualItemInput({
      ...initialManualItemForm(),
      productName: "U",
      costInput: "1,23456",
      totalWeightInput: "0",
      crateWeightInput: "-1",
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.fieldErrors.product_name).toMatch(/nombre/);
    expect(res.fieldErrors.cost_per_kg).toBe("Máximo 4 decimales.");
    expect(res.fieldErrors.total_weight_kg).toMatch(/peso total/);
    expect(res.fieldErrors.crate_weight_kg).toMatch(/caja/);
  });

  it.each([
    ["a 100 g crate typed by hand", { crateWeightInput: "0,1" }, "crate_weight_kg", "Una caja pesa entre 0,25 y 500 kg (o déjalo vacío)."],
    ["a 600 kg crate typed by hand", { crateWeightInput: "600" }, "crate_weight_kg", "Una caja pesa entre 0,25 y 500 kg (o déjalo vacío)."],
    ["a total that makes each crate 100 g", { totalWeightInput: "0,5" }, "total_weight_kg", "Salen 0,100 kg por caja y una caja pesa entre 0,25 y 500 kg: revisa el peso total o las cajas."],
    ["a total that makes each crate 600 kg", { totalWeightInput: "3000" }, "total_weight_kg", "Salen 600,000 kg por caja y una caja pesa entre 0,25 y 500 kg: revisa el peso total o las cajas."],
  ] as const)("refuses %s", (_label, over, field, message) => {
    const res = buildManualItemInput(filledForm(over));
    expect(res).toMatchObject({ ok: false, fieldErrors: { [field]: message } });
  });

  it("accepts the limits themselves: a 250 g tray", () => {
    expect(buildManualItemInput(filledForm({ crateWeightInput: "0,25", totalWeightInput: "1,25" })).ok).toBe(true);
  });

  it("requires at least one crate in some shop", () => {
    const res = buildManualItemInput(filledForm({ crates: { 1: 0, 2: 0, 3: 0 } }));
    expect(res).toEqual({ ok: false, fieldErrors: { crates_by_shop: "Asigna al menos 1 caja a una tienda." } });
  });

  it("reports pricing problems (price 0)", () => {
    const form = filledForm();
    const res = buildManualItemInput({ ...form, pricing: setPrice(form.pricing, "0") });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.fieldErrors.pricing).toMatch(/mayor que 0/);
  });

  it("keeps preset markups", () => {
    const form = filledForm();
    const res = buildManualItemInput({ ...form, pricing: applyPreset(form.pricing, 50) });
    expect(res.ok && res.input).toMatchObject({ markup_percent: 50, final_retail_price_per_kg: 3.76 });
  });
});

describe("ManualItemFormSchema (server side)", () => {
  const valid = {
    product_name: "Uva Blanca",
    category_bracket: "Fruta",
    cost_per_kg: 2.4,
    total_weight_kg: 50.5,
    crate_weight_kg: null,
    crates_by_shop: { "1": 2, "2": 0, "3": 3 },
    markup_percent: 35,
    final_retail_price_per_kg: 3.24,
    is_promo: false,
    supplier_name: null,
  };

  it("accepts a valid payload and rejects zero crates / sub-gram weights", () => {
    expect(ManualItemFormSchema.safeParse(valid).success).toBe(true);
    const noCrates = ManualItemFormSchema.safeParse({ ...valid, crates_by_shop: { "1": 0, "2": 0, "3": 0 } });
    expect(noCrates.success).toBe(false);
    const tiny = ManualItemFormSchema.safeParse({ ...valid, total_weight_kg: 0.0001 });
    expect(tiny.success).toBe(false);
  });

  it("maps issues to form fields", () => {
    const badPrice = ManualItemFormSchema.safeParse({ ...valid, final_retail_price_per_kg: -1 });
    expect(badPrice.success).toBe(false);
    if (!badPrice.success) expect(fieldErrorsFromIssues(badPrice.error.issues)).toEqual({ pricing: "Valor no válido." });

    const noCrates = ManualItemFormSchema.safeParse({ ...valid, crates_by_shop: { "1": 0, "2": 0, "3": 0 } });
    expect(noCrates.success).toBe(false);
    if (!noCrates.success) expect(fieldErrorsFromIssues(noCrates.error.issues)).toEqual({ crates_by_shop: "Asigna al menos 1 caja a una tienda." });
  });
});

describe("toCreateManualItemPayload", () => {
  it("converts kg to integer grams and omits empty optional keys", () => {
    const payload = toCreateManualItemPayload({
      product_name: "Uva Blanca",
      category_bracket: "Fruta",
      cost_per_kg: 2.4,
      total_weight_kg: 50.5,
      crate_weight_kg: null,
      crates_by_shop: { "1": 2, "2": 0, "3": 3 },
      markup_percent: 35,
      final_retail_price_per_kg: 3.24,
      is_promo: false,
      supplier_name: null,
    });
    expect(payload).toEqual({
      product_name: "Uva Blanca",
      category_bracket: "Fruta",
      cost_per_kg: 2.4,
      total_weight_grams: 50_500,
      crates_by_shop: { "1": 2, "2": 0, "3": 3 },
      markup_percent: 35,
      final_retail_price_per_kg: 3.24,
      is_promo: false,
    });
  });

  it("includes the crate weight and supplier when given", () => {
    const payload = toCreateManualItemPayload({
      product_name: "Nuez",
      category_bracket: "Frutos Secos",
      cost_per_kg: 6.1234,
      total_weight_kg: 10,
      crate_weight_kg: 0.333,
      crates_by_shop: { "1": 1, "2": 1, "3": 1 },
      markup_percent: 50,
      final_retail_price_per_kg: 9.19,
      is_promo: true,
      supplier_name: "Frutos Aragón",
    });
    expect(payload).toMatchObject({ crate_weight_grams: 333, supplier_name: "Frutos Aragón", total_weight_grams: 10_000 });
  });
});
