import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDraft, toDraftEdit } from "@/lib/admin/drafts";
import { buildManualItemInput, initialManualItemForm, nearProduct, syncManual, type ManualItemForm } from "@/lib/admin/manual-item";
import { canSavePrice, initPricing, keptPrice, lossSentence, setMarkup, setPrice, shareWords } from "@/lib/admin/pricing";
import { computePublishSummary } from "@/lib/admin/publish-summary";
import type { PriceBookRow } from "@/lib/price-book";
import { asOwner, resetRequest } from "../support/session";
import { createFakeSupabase } from "../support/fake-supabase";
import { makeDraft, uuid } from "./fixtures";

/** What a review of the first build of C, D and N reproduced. */

const mocks = vi.hoisted(() => ({ getServiceClient: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/features/server", () => ({ requireFeature: vi.fn(async () => undefined), featureOn: vi.fn(async () => true) }));
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<typeof import("@/lib/supabase/server")>()), getServiceClient: mocks.getServiceClient }));
const { publishDrafts } = await import("@/app/admin/unloading/actions");

const line = makeDraft({ product_name: "Kiwi", cost_per_kg: 2.56, product_current_price_per_kg: 3.65 });

describe("the price the screen saw (1)", () => {
  beforeEach(async () => {
    resetRequest();
    await asOwner();
  });

  it("goes with every item, null for a product without one", () => {
    const fresh = makeDraft({ product_is_active: false });
    const sum = computePublishSummary([resolveDraft(line, undefined, true), resolveDraft(fresh, undefined, true)]);
    expect(sum.items.map((i) => i.price_was)).toEqual([3.65, null]);
  });

  it("names a line skipped because the price changed, with the old and the new price", async () => {
    const id = uuid();
    const fake = createFakeSupabase({
      rpc: () => ({ data: { published: [], skipped: [{ invoice_line_id: id, reason: "PRICE_CHANGED" }] }, error: null }),
      query: () => ({ data: [{ id, products: { current_retail_price_per_kg: 2.99 } }], error: null }),
    });
    mocks.getServiceClient.mockReturnValue(fake.client);
    const outcome = await publishDrafts({ items: [{ invoice_line_id: id, markup_percent: 36.44, final_retail_price_per_kg: 3.65, is_promo: false, price_was: 3.65 }] });
    expect(fake.rpcCalls[0].args).toMatchObject({ p_items: [{ price_was: 3.65 }] });
    expect(outcome).toMatchObject({ ok: true, data: { skipped: [{ reason: "PRICE_CHANGED", message: "el precio cambió de 3,65 a 2,99 €/kg" }] } });
  });
});

describe("a saved edit and a price changed meanwhile (2)", () => {
  const moved = { ...line, product_current_price_per_kg: 2.99, product_is_promo: true };

  it("does not freeze the price with a tap on OFERTA or a rate", () => {
    const start = resolveDraft(line, undefined, true);
    const edit = toDraftEdit(start.pricing, true, 1, 10, { shopPrice: 3.65, untouched: true, offerSet: true });
    expect(resolveDraft(moved, edit, true)).toMatchObject({ isPromo: true, pricing: { price: 2.99, iva: 10 } });
  });

  it("drops a kept price when the shop's has changed, and keeps it while it has not", () => {
    const edit = toDraftEdit(setPrice(initPricing(2.56, 4), "3,89"), false, 1, undefined, { shopPrice: 3.65 });
    expect(resolveDraft(line, edit, true).pricing.price).toBe(3.89);
    expect(resolveDraft(moved, edit, true)).toMatchObject({ isPromo: true, pricing: { price: 2.99 } });
  });

  it("drops the typed price of a skipped line, scanned or added by hand, for the shop's", () => {
    const typed = { ...moved, invoice_source: "manual" as const, markup_percent: 36.44, final_retail_price_per_kg: 3.65 };
    const skipped = { cost: 2.56, markupInput: "", priceInput: "", source: "price" as const, isPromo: false, offerSet: true, untouched: true, followShop: true, updatedAt: 1 };
    for (const waiting of [typed, moved]) for (const keep of [true, false]) expect(resolveDraft(waiting, skipped, keep).pricing.price).toBe(2.99);
    // It goes on following the shops, should the price change once more.
    expect(resolveDraft({ ...typed, product_current_price_per_kg: 2.8 }, skipped, true).pricing.price).toBe(2.8);
  });

  it("keeps a margin he chose", () => {
    const edit = toDraftEdit(setMarkup(initPricing(2.56, 4), "50"), false, 1, undefined, { shopPrice: 3.65 });
    expect(resolveDraft(moved, edit, true).pricing.markup).toBe(50);
  });
});

describe("a name typed without its accent (3)", () => {
  const datil = { product_id: uuid(), name: "Dátil", sold_by: "weight", is_active: true, is_promo: false, iva_percent: 10, price_per_kg: 6 } as PriceBookRow;
  const form = (productName: string, over: Partial<ManualItemForm> = {}): ManualItemForm =>
    syncManual({ ...initialManualItemForm(), productName, costInput: "2", totalWeightInput: "10", crates: { 1: 1, 2: 0, 3: 0 }, ...over }, [datil], false);

  it("asks before it creates a second product", () => {
    expect(nearProduct(form("Datil"), [datil])?.name).toBe("Dátil");
    expect(nearProduct(form("Dá til"), [datil])?.name).toBe("Dátil");
    expect(nearProduct(form("dátil "), [datil])).toBeUndefined();
    expect(buildManualItemInput(form("Datil"), [datil])).toMatchObject({ ok: false, fieldErrors: { same_as: "Di si es el mismo producto." } });
  });

  it("uses the matched product's own name when he says it is that one, or types it", () => {
    const same = buildManualItemInput(form("Datil", { sameAs: { name: "Datil", same: true } }), [datil]);
    expect(same).toMatchObject({ ok: true, input: { product_name: "Dátil" } });
    expect(buildManualItemInput(form("DÁTIL"), [datil])).toMatchObject({ ok: true, input: { product_name: "Dátil" } });
  });

  it("takes nothing from it when he says it is another one", () => {
    const other = form("Datil", { sameAs: { name: "Datil", same: false } });
    expect(other.pricing.iva).toBe(4);
    expect(buildManualItemInput(other, [datil])).toMatchObject({ ok: true, input: { product_name: "Datil" } });
  });
});

describe("what can be saved and what it says (7, 9, 10)", () => {
  it("saves neither an invalid margin nor an invalid price", () => {
    const start = keptPrice(2, 4, 3);
    expect([start, setMarkup(start, "1000"), setMarkup(start, ""), setPrice(start, "0"), setPrice(start, "x")].map((s) => canSavePrice(s))).toEqual([true, false, false, false, false]);
    expect(canSavePrice(keptPrice(0, null, 3))).toBe(true);
  });

  it("says the share of the sale with a real minus, the same everywhere", () => {
    expect(shareWords(keptPrice(2.56, 4, 3.65))).toBe("27 % de la venta");
    // Below cost "Pierdes … por kilo." says it; a negative share of the sale says nothing more.
    expect(shareWords(keptPrice(2, 4, 1.25))).toBeNull();
    expect(setPrice(initPricing(2, 4), "1,25").markupInput).toBe("−40,19");
    expect(setMarkup(initPricing(2, 4), "−40,19").markup).toBe(-40.19);
  });

  it("says what is lost on each kilo below cost", () => {
    expect(lossSentence(keptPrice(2, 4, 1.67))).toBe("Pierdes 0,42 € por kilo.");
    expect(lossSentence(keptPrice(2, 4, 2.09))).toBeNull();
    expect(lossSentence(keptPrice(1, 4, 1.04))).toBe("Pierdes 0,01 € por kilo.");
    expect(lossSentence(keptPrice(2, null, 1))).toBeNull();
  });
});
