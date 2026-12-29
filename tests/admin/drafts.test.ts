import { describe, expect, it } from "vitest";
import {
  assignableDrafts,
  autoMatchedLineId,
  candidateChoices,
  crateSplit,
  deliveryLabel,
  draftImageUrl,
  emptyCratesByShop,
  gramsForCrates,
  groupDraftsByCategory,
  initialCrateCount,
  otherChoices,
  pickLineNotice,
  remainingCrates,
  resolveDraft,
  sumCratesByShop,
  toDraftEdit,
} from "@/lib/admin/drafts";
import { initPricing, setPrice } from "@/lib/admin/pricing";
import { normalizeShops } from "@/lib/shops";
import { makeAnalysis, makeDraft, makeEvent } from "./fixtures";

describe("crates", () => {
  it("sums confirmed crates per shop and computes what is left on the van", () => {
    const events = [makeEvent({ shop_id: 1, confirmed_crates: 4 }), makeEvent({ shop_id: 3, confirmed_crates: 2 }), makeEvent({ shop_id: 1, confirmed_crates: 1 })];
    expect(sumCratesByShop(events)).toEqual({ 1: 5, 2: 0, 3: 2 });
    const line = makeDraft({ crates_bought: 10, events });
    expect(line.crates_unloaded).toBe(7);
    expect(remainingCrates(line)).toBe(3);
    expect(remainingCrates({ crates_bought: 5, crates_unloaded: 7 })).toBe(0);
  });

  it("starts every shop at 0 crates", () => {
    expect(emptyCratesByShop()).toEqual({ 1: 0, 2: 0, 3: 0 });
  });

  it("converts crates to integer grams proportionally", () => {
    expect(gramsForCrates({ crates_bought: 3, total_weight_grams: 10_000 }, 1)).toBe(3333);
    expect(gramsForCrates({ crates_bought: 3, total_weight_grams: 10_000 }, 3)).toBe(10_000);
    expect(gramsForCrates({ crates_bought: 0, total_weight_grams: 10_000 }, 1)).toBe(0);
    expect(gramsForCrates({ crates_bought: 3, total_weight_grams: 10_000 }, 0)).toBe(0);
  });
});

describe("card display", () => {
  it("shows the proposed crate crop first, then the product's till image", () => {
    expect(draftImageUrl({ proposed_image_url: "https://x/crop.jpg", product_image_url: "https://x/pos.jpg" })).toBe("https://x/crop.jpg");
    expect(draftImageUrl({ proposed_image_url: null, product_image_url: "https://x/pos.jpg" })).toBe("https://x/pos.jpg");
    expect(draftImageUrl({ proposed_image_url: null, product_image_url: null })).toBeNull();
  });

  it("names the delivery: the supplier always, the factura when known, and its day", () => {
    expect(deliveryLabel(makeDraft())).toBe("Frutas Ebro SL, factura A-100, del 16 de diciembre");
    expect(deliveryLabel(makeDraft({ supplier_name: null, invoice_number: null, invoice_source: "manual" }))).toBe("Entrada manual, del 16 de diciembre");
    expect(deliveryLabel(makeDraft({ supplier_name: null, invoice_number: null }))).toBe("Proveedor desconocido, del 16 de diciembre");
  });

  it("says in which shops the crates are, and how many are in none", () => {
    const shops = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
    const events = [makeEvent({ shop_id: 1, confirmed_crates: 8 }), makeEvent({ shop_id: 3, confirmed_crates: 2 })];
    expect(crateSplit(makeDraft({ crates_bought: 20, events }), shops)).toBe("Tienda 1: 8, Tienda 3: 2, sin asignar: 10");
    expect(crateSplit(makeDraft({ crates_bought: 10, events }), shops)).toBe("Tienda 1: 8, Tienda 3: 2");
    expect(crateSplit(makeDraft({ crates_bought: 6 }), shops)).toBe("Sin asignar: 6");
  });
});

describe("groupDraftsByCategory", () => {
  it("uses the fixed category order, omits empty groups and sorts by Spanish name", () => {
    const lines = [
      makeDraft({ product_name: "Nuez", category_bracket: "Frutos Secos" }),
      makeDraft({ product_name: "Zanahoria", category_bracket: "Verdura" }),
      makeDraft({ product_name: "Ñora", category_bracket: "Fruta" }),
      makeDraft({ product_name: "naranja", category_bracket: "Fruta" }),
      makeDraft({ product_name: "Albaricoque", category_bracket: "Fruta" }),
      makeDraft({ product_name: "Huevos", category_bracket: "Otros" }),
    ];
    const groups = groupDraftsByCategory(lines, (l) => l);
    expect(groups.map((g) => g.category)).toEqual(["Fruta", "Verdura", "Frutos Secos", "Otros"]);
    expect(groups[0].items.map((l) => l.product_name)).toEqual(["Albaricoque", "naranja", "Ñora"]);
  });

  it("breaks name ties by creation time", () => {
    const later = makeDraft({ product_name: "Uva", category_bracket: "Fruta", created_at: "2026-12-16T09:00:00Z" });
    const earlier = makeDraft({ product_name: "Uva", category_bracket: "Fruta", created_at: "2026-12-16T08:00:00Z" });
    expect(groupDraftsByCategory([later, earlier], (l) => l)[0].items).toEqual([earlier, later]);
  });

  it("groups wrapped items through the accessor", () => {
    const wrapped = [makeDraft({ category_bracket: "Verdura" }), makeDraft({ category_bracket: "Fruta" })].map((line) => ({ line }));
    expect(groupDraftsByCategory(wrapped, (w) => w.line).map((g) => g.category)).toEqual(["Fruta", "Verdura"]);
  });
});

describe("crate photo matching", () => {
  const tomato = makeDraft({ product_name: "Tomate", crates_bought: 50 });
  const done = makeDraft({ product_name: "Pera", crates_bought: 2, events: [makeEvent({ confirmed_crates: 2 })] });
  const apple = makeDraft({ product_name: "Manzana", crates_bought: 20, brand_name: null });
  const drafts = [tomato, done, apple];

  it("auto-matches only confident matches that still have crates", () => {
    expect(autoMatchedLineId(makeAnalysis({ matched_invoice_line_id: tomato.invoice_line_id, confidence_score: 0.6 }), drafts)).toBe(tomato.invoice_line_id);
    expect(autoMatchedLineId(makeAnalysis({ matched_invoice_line_id: tomato.invoice_line_id, confidence_score: 0.59 }), drafts)).toBeNull();
    expect(autoMatchedLineId(makeAnalysis({ matched_invoice_line_id: done.invoice_line_id, confidence_score: 0.95 }), drafts)).toBeNull();
    expect(autoMatchedLineId(makeAnalysis({ matched_invoice_line_id: makeDraft().invoice_line_id }), drafts)).toBeNull();
    expect(autoMatchedLineId(makeAnalysis({ matched_invoice_line_id: null }), drafts)).toBeNull();
  });

  it("lists candidates best first with fresh remaining counts, skipping stale lines", () => {
    const analysis = makeAnalysis({
      matched_invoice_line_id: apple.invoice_line_id,
      confidence_score: 0.4,
      candidates: [
        { invoice_line_id: tomato.invoice_line_id, product_name: "Tomate", brand_name: null, remaining_unallocated_crates: 99, score: 0.8 },
        { invoice_line_id: done.invoice_line_id, product_name: "Pera", brand_name: null, remaining_unallocated_crates: 2, score: 0.9 },
        { invoice_line_id: apple.invoice_line_id, product_name: "Manzana", brand_name: null, remaining_unallocated_crates: 20, score: 0.4 },
      ],
    });
    const choices = candidateChoices(analysis, drafts);
    expect(choices.map((c) => c.product_name)).toEqual(["Manzana", "Tomate"]);
    expect(choices[1]).toMatchObject({ remaining: 50, score: 0.8 });
    const others = otherChoices(drafts, new Set(choices.map((c) => c.invoice_line_id)));
    expect(others).toEqual([]);
    expect(otherChoices(drafts, new Set()).map((c) => c.product_name)).toEqual(["Manzana", "Tomate"]);
  });

  it("only offers lines with crates left", () => {
    expect(assignableDrafts(drafts).map((d) => d.product_name)).toEqual(["Manzana", "Tomate"]);
  });

  it("offers open published lines next to the drafts, flagged as published", () => {
    const orange = makeDraft({ product_name: "Naranja", status: "published", published_at: new Date().toISOString(), crates_bought: 50, events: [makeEvent({ confirmed_crates: 20, posted: true })] });
    const lines = [...drafts, orange];
    expect(assignableDrafts(lines).map((d) => d.product_name)).toEqual(["Manzana", "Naranja", "Tomate"]);
    const analysis = makeAnalysis({ matched_invoice_line_id: orange.invoice_line_id, confidence_score: 0.9 });
    expect(autoMatchedLineId(analysis, lines)).toBe(orange.invoice_line_id);
    expect(candidateChoices(analysis, lines)[0]).toMatchObject({ product_name: "Naranja", remaining: 30, published: true });
    expect(otherChoices(lines, new Set([orange.invoice_line_id])).map((c) => [c.product_name, c.published])).toEqual([
      ["Manzana", false],
      ["Tomate", false],
    ]);
  });

  it("explains why the owner has to pick the line", () => {
    // AI unsure (no match, or below the auto-match threshold).
    expect(pickLineNotice(makeAnalysis({ matched_invoice_line_id: null }), drafts)).toMatch(/no queda claro/);
    expect(pickLineNotice(makeAnalysis({ matched_invoice_line_id: tomato.invoice_line_id, confidence_score: 0.59 }), drafts)).toMatch(/no queda claro/);
    // Confident match that still has crates: the owner tapped "Cambiar producto".
    expect(pickLineNotice(makeAnalysis({ matched_invoice_line_id: tomato.invoice_line_id, confidence_score: 0.9 }), drafts)).toBe("Elige el producto de la factura.");
    // Confident match on a line with no crates left (or no longer offered).
    expect(pickLineNotice(makeAnalysis({ matched_invoice_line_id: done.invoice_line_id, confidence_score: 0.9 }), drafts)).toMatch(/ya no tiene cajas pendientes/);
    expect(pickLineNotice(makeAnalysis({ matched_invoice_line_id: makeDraft().invoice_line_id, confidence_score: 0.9 }), drafts)).toMatch(/ya no tiene cajas pendientes/);
  });

  it("pre-fills the editable number clamped to [1, remaining]", () => {
    expect(initialCrateCount(15, 50)).toEqual({ value: 15, exceeded: false, noneDetected: false });
    expect(initialCrateCount(60, 50)).toEqual({ value: 50, exceeded: true, noneDetected: false });
    expect(initialCrateCount(0, 50)).toEqual({ value: 1, exceeded: false, noneDetected: true });
    expect(initialCrateCount(5, 0)).toEqual({ value: 1, exceeded: true, noneDetected: false });
  });
});

describe("resolveDraft (client edits merged with server data)", () => {
  it("uses the server values when there is no edit", () => {
    const line = makeDraft({ cost_per_kg: 2, markup_percent: 35, final_retail_price_per_kg: 2.82, is_promo: true });
    const r = resolveDraft(line, undefined, false);
    expect(r).toMatchObject({ edited: false, isPromo: true });
    expect(r.pricing).toMatchObject({ markup: 35, price: 2.82 });
  });

  it("never loses the owner's edit on refresh", () => {
    const line = makeDraft({ cost_per_kg: 2 });
    const edit = toDraftEdit(setPrice(initPricing(2, 4), "3,10"), true, 1);
    const r = resolveDraft(line, edit, false);
    expect(r).toMatchObject({ edited: true, isPromo: true });
    expect(r.pricing).toMatchObject({ price: 3.1, priceInput: "3,10", markup: 48.33, source: "price" });
  });

  it("rebases an edit onto a changed server cost keeping the driving field", () => {
    const edit = toDraftEdit(setPrice(initPricing(2, 4), "3"), false, 1);
    const r = resolveDraft(makeDraft({ cost_per_kg: 2.5 }), edit, false);
    expect(r.pricing).toMatchObject({ cost: 2.5, price: 3, markup: 14.83 });
  });
});
