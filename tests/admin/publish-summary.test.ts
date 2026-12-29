import { describe, expect, it } from "vitest";
import { resolveDraft, toDraftEdit, type ResolvedDraft } from "@/lib/admin/drafts";
import { initPricing, setPrice } from "@/lib/admin/pricing";
import { computePublishSummary, publishedMessage, publishSentence, winningDraftsByProduct } from "@/lib/admin/publish-summary";
import type { DraftLineDto } from "@/lib/admin/types";
import { makeDraft, makeEvent, uuid } from "./fixtures";

function withPrice(line: DraftLineDto, rawPrice: string, isPromo = false): ResolvedDraft {
  return resolveDraft(line, toDraftEdit(setPrice(initPricing(line.cost_per_kg, 4), rawPrice), isPromo, 1), false);
}

describe("computePublishSummary", () => {
  it("computes per-shop intake from the unloaded crates", () => {
    const tomato = makeDraft({
      crates_bought: 10,
      total_weight_grams: 60_000,
      events: [makeEvent({ shop_id: 1, confirmed_crates: 4 }), makeEvent({ shop_id: 2, confirmed_crates: 3 })],
    });
    const pear = makeDraft({ crates_bought: 3, total_weight_grams: 10_000, events: [makeEvent({ shop_id: 2, confirmed_crates: 1 }), makeEvent({ shop_id: 3, confirmed_crates: 2 })] });
    const s = computePublishSummary([resolveDraft(tomato, undefined, false), resolveDraft(pear, undefined, false)]);
    expect(s.perShop[1]).toEqual({ crates: 4, grams: 24_000, lines: 1 });
    expect(s.perShop[2]).toEqual({ crates: 4, grams: 18_000 + 3333, lines: 2 });
    expect(s.perShop[3]).toEqual({ crates: 2, grams: 6667, lines: 1 });
    expect(s.unassigned).toEqual([{ invoice_line_id: tomato.invoice_line_id, product_name: tomato.product_name, crates: 3 }]);
    expect(s.items).toHaveLength(2);
    expect(s.canPublish).toBe(true);
  });

  it("blocks publishing when a price is 0 and lists it", () => {
    const ok = makeDraft();
    const zero = makeDraft({ product_name: "Kiwi" });
    const s = computePublishSummary([resolveDraft(ok, undefined, false), withPrice(zero, "0")]);
    expect(s.canPublish).toBe(false);
    expect(s.blocked).toEqual([{ invoice_line_id: zero.invoice_line_id, product_name: "Kiwi", issues: ["PRICE_NOT_POSITIVE"] }]);
    expect(s.items.map((i) => i.invoice_line_id)).toEqual([ok.invoice_line_id]);
  });

  it("warns about markups below 15 % and lines the AI flagged", () => {
    const cheap = makeDraft({ product_name: "Limón", cost_per_kg: 2 });
    const flagged = makeDraft({ product_name: "Caqui", needs_review: true });
    const s = computePublishSummary([withPrice(cheap, "2,20"), resolveDraft(flagged, undefined, false)]);
    expect(s.lowMarkup).toEqual([{ invoice_line_id: cheap.invoice_line_id, product_name: "Limón", markup: 5.26 }]);
    expect(s.needsReview.map((n) => n.product_name)).toEqual(["Caqui"]);
    expect(s.canPublish).toBe(true);
  });

  it("counts price changes, new products and OFERTA per product (latest line wins)", () => {
    const productId = uuid();
    const older = makeDraft({ product_id: productId, created_at: "2026-12-16T06:00:00Z", product_current_price_per_kg: 2.82 });
    const newer = makeDraft({ product_id: productId, created_at: "2026-12-16T08:00:00Z", product_current_price_per_kg: 2.82 });
    const unchanged = makeDraft({ product_current_price_per_kg: 2.82 }); // server draft price 2.82
    const brandNew = makeDraft({ product_is_active: false });
    const drafts = [resolveDraft(older, undefined, false), withPrice(newer, "3,10", true), resolveDraft(unchanged, undefined, false), resolveDraft(brandNew, undefined, false)];

    const winners = winningDraftsByProduct(drafts);
    expect(winners.get(productId)?.line.invoice_line_id).toBe(newer.invoice_line_id);

    const s = computePublishSummary(drafts);
    expect(s.priceChanges).toBe(1);
    expect(s.newProducts).toBe(1);
    expect(s.promoCount).toBe(1);
    expect(s.totalLines).toBe(4);
    expect(s.items).toHaveLength(4);
  });

  it("breaks created_at ties by the higher line id, like publish_invoice_lines", () => {
    const productId = uuid();
    const at = "2026-12-16T06:00:00.123456+00:00";
    const low = makeDraft({ invoice_line_id: "00000000-0000-4000-8000-000000000001", product_id: productId, created_at: at });
    const high = makeDraft({ invoice_line_id: "ffffffff-0000-4000-8000-000000000001", product_id: productId, created_at: at });
    expect(winningDraftsByProduct([resolveDraft(high, undefined, false), resolveDraft(low, undefined, false)]).get(productId)?.line.invoice_line_id).toBe(high.invoice_line_id);
    expect(winningDraftsByProduct([resolveDraft(low, undefined, false), resolveDraft(high, undefined, false)]).get(productId)?.line.invoice_line_id).toBe(high.invoice_line_id);
    // Microseconds count (Date would truncate them).
    const later = makeDraft({ invoice_line_id: low.invoice_line_id, product_id: productId, created_at: "2026-12-16T06:00:00.123457+00:00" });
    expect(winningDraftsByProduct([resolveDraft(later, undefined, false), resolveDraft(high, undefined, false)]).get(productId)?.line.created_at).toBe(later.created_at);
  });

  it("cannot publish an empty list", () => {
    expect(computePublishSummary([]).canPublish).toBe(false);
  });
});

describe("publishSentence", () => {
  const says = (priceChanges: number, newProducts: number, promoCount: number, offers = true) => publishSentence({ priceChanges, newProducts, promoCount }, offers);

  it("says what changes for the customer, in the singular for one and nothing for none", () => {
    expect(says(8, 1, 2)).toBe("Cambian 8 precios. Hay 1 producto nuevo y 2 en oferta.");
    expect(says(1, 0, 1)).toBe("Cambia 1 precio. Hay 1 producto en oferta.");
    expect(says(0, 3, 0)).toBe("No cambia ningún precio. Hay 3 productos nuevos.");
    expect(says(2, 0, 0)).toBe("Cambian 2 precios.");
    // OFERTA switched off in "Funciones": not a word about it.
    expect(says(2, 0, 4, false)).toBe("Cambian 2 precios.");
  });
});

describe("publishedMessage", () => {
  it("counts what was published, in Spanish singular and plural", () => {
    expect(publishedMessage(1, [])).toBe("1 producto publicado en las 3 tiendas");
    expect(publishedMessage(5, [])).toBe("5 productos publicados en las 3 tiendas");
    // With a list for the scales, not every shop has the price yet.
    expect(publishedMessage(5, [], true)).toBe("5 productos publicados");
  });

  it("names the lines the server skipped and why", () => {
    expect(
      publishedMessage(2, [
        { product_name: "Naranja", message: "ya estaba publicada" },
        { product_name: "Kiwi", message: "ya no existe" },
      ]),
    ).toBe("2 productos publicados en las 3 tiendas. Omitidos: Naranja (ya estaba publicada), Kiwi (ya no existe)");
  });
});
