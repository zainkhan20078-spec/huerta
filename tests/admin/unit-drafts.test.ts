import { describe, expect, it } from "vitest";
import { groupDraftsByCategory, resolveDraft, type DraftEdit } from "@/lib/admin/drafts";
import { offerWords } from "@/lib/admin/offer-form";
import { toPublishItem } from "@/lib/admin/pricing";
import { computePublishSummary } from "@/lib/admin/publish-summary";
import { PublishDraftsActionSchema } from "@/lib/admin/schemas";
import type { DraftLineDto } from "@/lib/admin/types";
import { buildManualUnitInput, initialManualUnitForm, toCreateManualUnitPayload } from "@/lib/admin/manual-unit-item";

const ID = "11111111-1111-4111-8111-111111111111";

function cola(over: Partial<DraftLineDto> = {}, unit: Partial<NonNullable<DraftLineDto["unit"]>> = {}): DraftLineDto {
  return {
    invoice_line_id: ID,
    invoice_id: ID,
    product_id: ID,
    product_name: "Refresco de cola Demo 2 L",
    category_bracket: "Envasados",
    product_image_url: null,
    product_current_price_per_kg: 0,
    product_is_promo: false,
    product_iva: 21,
    last_purchase: null,
    iva_percent: 21,
    iva_printed: null,
    published_at: null,
    product_is_active: false,
    supplier_name: null,
    invoice_number: null,
    invoice_date: "2026-12-28",
    invoice_source: "ai",
    raw_product_name: "COLA DEMO 2L",
    brand_name: null,
    crates_bought: 3,
    crates_unloaded: 2,
    total_weight_grams: 0,
    weight_per_crate_grams: 0,
    cost_per_kg: 0,
    markup_percent: 35,
    final_retail_price_per_kg: 0,
    is_promo: false,
    proposed_image_url: null,
    needs_review: false,
    status: "draft",
    created_at: "2026-12-28T08:00:00Z",
    events: [],
    crates_by_shop: { 1: 1, 2: 1, 3: 0 },
    unit: { units_per_case: 12, line_amount: 36, cost_per_unit: null, product_units_per_case: 12, offer_said: false, offer: null, product_offer: null, min_units: 6, ...unit },
    ...over,
  };
}
const edit = (over: Partial<DraftEdit>): DraftEdit => ({ cost: 0, markupInput: "", priceInput: "", source: "markup", isPromo: false, updatedAt: 1, untouched: true, ...over });

describe("a draft of goods by the case", () => {
  it("costs what the line cost over its units, and proposes 35 % at its own rate", () => {
    const d = resolveDraft(cola(), undefined, true);
    expect([d.pricing.cost, d.pricing.price, d.unit?.unitsPerCase]).toEqual([1, 1.7, 12]);
  });

  it("asks for the case size before anything, and never guesses it", () => {
    const missing = resolveDraft(cola({}, { units_per_case: null }), undefined, true);
    expect(missing.unit).toMatchObject({ unitsPerCase: null, asked: true });
    expect(computePublishSummary([missing]).blocked[0].issues).toEqual(["CASE_SIZE_MISSING"]);
    const typed = resolveDraft(cola({}, { units_per_case: null }), edit({ unitsPerCase: 12 }), true);
    expect([typed.pricing.cost, typed.pricing.price]).toEqual([1, 1.7]);
    expect(computePublishSummary([typed]).items[0]).toMatchObject({ final_unit_price: 1.7, units_per_case: 12 });
  });

  it("keeps the price and the offer of a product on sale", () => {
    const d = resolveDraft(cola({ product_is_active: true, product_current_price_per_kg: 1.5 }, { product_offer: { units: 2, price: 2.8 } }), undefined, true);
    expect([d.pricing.price, d.unit?.offer]).toEqual([1.5, { units: 2, price: 2.8 }]);
  });

  it("sends the offer and the minimum only when he has touched them", () => {
    const plain = resolveDraft(cola({ product_is_active: true, product_current_price_per_kg: 1.5 }), undefined, true);
    const item = computePublishSummary([plain]).items[0];
    expect(item).not.toHaveProperty("offer_units");
    expect(item).not.toHaveProperty("min_units");
    const set = resolveDraft(cola({ product_is_active: true, product_current_price_per_kg: 1.5 }), edit({ offer: { units: 2, price: 2.8 }, min: 8 }), true);
    const sent = computePublishSummary([set]).items[0];
    expect(sent).toMatchObject({ offer_units: 2, offer_price: 2.8, min_units: 8 });
    expect(PublishDraftsActionSchema.parse({ items: [sent] }).items[0]).toMatchObject({ offer_units: 2, min_units: 8, final_unit_price: 1.5 });
  });

  it("says that publishing ends an offer that saves nothing at the new price", () => {
    const d = resolveDraft(cola({ product_is_active: true, product_current_price_per_kg: 1.5 }, { product_offer: { units: 2, price: 2.8 } }), edit({ priceInput: "1,35", source: "price", untouched: false, shopPrice: 1.5 }), true);
    expect(computePublishSummary([d]).endedOffers).toEqual(["Se quita la oferta de Refresco de cola Demo 2 L: con 1,35 €/ud, 2 sueltas cuestan 2,70 €."]);
  });

  it("refuses an offer he made that is dearer than single units", () => {
    const d = resolveDraft(cola({ product_is_active: true, product_current_price_per_kg: 1.5 }), edit({ offer: { units: 2, price: 3.1 } }), true);
    expect(computePublishSummary([d]).blocked[0].issues).toEqual(["OFFER_DEARER"]);
  });

  it("is listed in its own group", () => {
    const groups = groupDraftsByCategory([cola()], (d) => d);
    expect(groups.map((g) => g.category)).toEqual(["Envasados"]);
  });

  it("counts units, not kilos, into each shop", () => {
    const summary = computePublishSummary([resolveDraft(cola(), undefined, true)]);
    expect([summary.perShop[1].units, summary.perShop[1].crates, summary.perShop[1].grams]).toEqual([12, 1, 0]);
  });

  it("turns a weighed line down as before: toPublishItem alone", () => {
    expect(toPublishItem(ID, resolveDraft(cola(), undefined, true).pricing, false).ok).toBe(true);
  });
});

describe("the words of an offer", () => {
  it("says what is saved, the margin, the tablet and the scale", () => {
    expect(offerWords({ units: 2, price: 2.8, unitPrice: 1.5, cost: 1, iva: 21 })).toEqual({
      error: null,
      saves: "Sueltas cuestan 3,00 €: el cliente ahorra 0,20 €. Margen con la oferta: 10,94 %.",
      tablet: "En la tablet: 2 uds 2,80 €, 3 uds 4,30 €.",
      scale: "En la balanza: desde 2 uds, a 1,40 € cada una. 3 uds 4,20 €.",
      underCost: null,
    });
  });

  it("refuses dearer, says nothing is saved, and warns below cost", () => {
    expect(offerWords({ units: 2, price: 3.1, unitPrice: 1.5, cost: null, iva: null }).error).toBe("La oferta sale más cara: 2 sueltas cuestan 3,00 €.");
    expect(offerWords({ units: 2, price: 3, unitPrice: 1.5, cost: null, iva: null }).error).toBe("Así no hay oferta: 2 sueltas ya cuestan 3,00 €.");
    expect(offerWords({ units: 2, price: 2.4, unitPrice: 1.5, cost: 1, iva: 21 }).underCost).toBe("Con la oferta vendes por debajo del coste (2,52 €).");
    expect(offerWords({ units: 2, price: 2.75, unitPrice: 1.5, cost: null, iva: null }).scale).toBe("En la balanza: desde 2 uds, a 1,37 € cada una. No es exacto: 2 salen a 2,74 €.");
  });
});

describe("goods by unit, by hand", () => {
  const filled = { ...initialManualUnitForm(), productName: "Refresco de cola Demo 2 L", unitsPerCaseInput: "12", costInput: "12,00", chosenIva: 21 as const, crates: { 1: 1, 2: 1, 3: 1 } };

  it("builds the payload with the case, its cost as on the invoice, and no category", () => {
    const built = buildManualUnitInput({ ...filled, priceInput: "1,50", offer: { units: 2, price: 2.8 }, minInput: "6" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(toCreateManualUnitPayload(built.input)).toEqual({
      sold_by: "unit",
      product_name: "Refresco de cola Demo 2 L",
      units_per_case: 12,
      cost_per_case: 12,
      crates_by_shop: { "1": 1, "2": 1, "3": 1 },
      markup_percent: expect.any(Number),
      final_unit_price: 1.5,
      is_promo: false,
      iva_percent: 21,
      offer_units: 2,
      offer_price: 2.8,
      min_units: 6,
    });
  });

  it("asks for the case, the rate and a size in the name", () => {
    const built = buildManualUnitInput({ ...filled, productName: "Refresco de cola", unitsPerCaseInput: "", chosenIva: null });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.fieldErrors).toMatchObject({ units_per_case: "Escribe cuántas unidades trae la caja.", iva_percent: "Elige el IVA.", product_name: "Pon el tamaño en el nombre: Refresco de cola 2 L." });
  });
});
