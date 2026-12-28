import { describe, expect, it } from "vitest";
import { initialOf, productsFor, rankPopular, searchProducts, TOP_COUNT, TOP_SCREEN } from "@/components/pos/sale-tabs";
import type { CategoryBracket, Product } from "@/lib/contracts";
import { inventoryKey } from "@/lib/pos/catalog";

function product(id: string, name: string, category: CategoryBracket = "Fruta", is_promo = false): Product {
  return { id, name, category_bracket: category, image_url: null, default_crate_weight_grams: 10_000, current_retail_price_per_kg: 1, is_promo, is_active: true, updated_at: "2026-12-28T00:00:00Z" };
}

/** p00..p29, already in name order. */
const catalogue = Array.from({ length: 30 }, (_, i) => product(`p${String(i).padStart(2, "0")}`, `Producto ${String(i).padStart(2, "0")}`));
/** `n` sale lines of each listed product. */
const lines = (counts: Record<string, number>) => Object.entries(counts).flatMap(([id, n]) => Array<string>(n).fill(id));

describe("rankPopular", () => {
  it("ranks by sale lines, ties by name, and ignores products no longer on sale", () => {
    const sold = lines(Object.fromEntries(catalogue.slice(0, 14).map((p, i) => [p.id, i + 1])));
    const ranked = rankPopular([...sold, "gone", "gone", "p13"], catalogue, {}, 1);
    expect(ranked[0]).toBe("p13");
    expect(ranked[1]).toBe("p12");
    expect(ranked).not.toContain("gone");
    expect(ranked).toHaveLength(14);
  });

  it("stops at two screens", () => {
    const sold = lines(Object.fromEntries(catalogue.map((p) => [p.id, 2])));
    expect(rankPopular(sold, catalogue, {}, 1)).toEqual(catalogue.slice(0, TOP_COUNT).map((p) => p.id));
  });

  it("completes a short list with what the shop has most of, then by name", () => {
    const inventory = { [inventoryKey(1, "p05")]: 9_000, [inventoryKey(1, "p07")]: 20_000, [inventoryKey(2, "p09")]: 50_000 };
    const ranked = rankPopular(["p01"], catalogue, inventory, 1);
    expect(ranked.slice(0, 5)).toEqual(["p01", "p07", "p05", "p00", "p02"]);
    expect(ranked).toHaveLength(TOP_COUNT);
  });
});

describe("productsFor", () => {
  it("shows the best twelve first, each screen in name order", () => {
    // Most sold: p29 down to p06, so the first screen is p18..p29.
    const popular = catalogue.slice(6).map((p) => p.id).reverse();
    const top = productsFor("top", catalogue, popular).map((p) => p.id);
    expect(top.slice(0, TOP_SCREEN)).toEqual(catalogue.slice(18).map((p) => p.id));
    expect(top.slice(TOP_SCREEN)).toEqual(catalogue.slice(6, 18).map((p) => p.id));
  });

  it("groups dried fruit and the rest, and filters offers and categories", () => {
    const mixed = [product("a", "Almendra", "Frutos Secos"), product("b", "Borraja", "Verdura"), product("h", "Huevos", "Otros", true)];
    expect(productsFor("secos", mixed, []).map((p) => p.id)).toEqual(["a", "h"]);
    expect(productsFor("Ofertas", mixed, []).map((p) => p.id)).toEqual(["h"]);
    expect(productsFor("Verdura", mixed, []).map((p) => p.id)).toEqual(["b"]);
    expect(productsFor("Todo", mixed, [])).toHaveLength(3);
  });
});

describe("initialOf", () => {
  it("files accented names under their letter and keeps Ñ", () => {
    expect(initialOf("Árandano")).toBe("A");
    expect(initialOf("ñora")).toBe("Ñ");
    expect(initialOf(" champiñón")).toBe("C");
  });
});

describe("searchProducts", () => {
  it("finds every word typed, without accents or capitals, in the list's order", () => {
    const list = [product("a", "Limón"), product("b", "Manzana Golden"), product("c", "Ñora")];
    expect(searchProducts(list, "limon").map((p) => p.id)).toEqual(["a"]);
    expect(searchProducts(list, " golden  manz ").map((p) => p.id)).toEqual(["b"]);
    expect(searchProducts(list, "nora").map((p) => p.id)).toEqual(["c"]);
    expect(searchProducts(list, "pera")).toEqual([]);
  });
});
