import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { StockTable } from "@/components/pos/StockTable";
import type { Product } from "@/lib/contracts";
import { normalizeShops } from "@/lib/shops";

/** WCAG 2.5.3, label in name: what is read out starts with what is seen, in the order it is seen. */

const product = (over: Partial<Product>): Product => ({
  id: "00000000-0000-4000-8000-0000000000bb",
  name: "Uva Negra",
  category_bracket: "Fruta",
  image_url: "/demo/products/uva-negra.webp",
  default_crate_weight_grams: 3_000,
  current_retail_price_per_kg: 3.25,
  is_promo: false,
  is_active: true,
  updated_at: "2026-12-28T08:00:00Z",
  ...over,
});
const labels = (html: string) => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1].replaceAll("\u00a0", " "));
const tile = (p: Product, grams: number) =>
  labels(renderToStaticMarkup(createElement(ProductGrid, { products: [p], inventory: { [`1:${p.id}`]: grams }, units: {}, notCurrent: {}, today: "2027-02-01", shopId: 1, flashProductId: null, onSelect: () => {} })))[0];

describe("spoken names", () => {
  it("reads a photo card from its price card down, as it is drawn", () => {
    expect(tile(product({ is_promo: true }), 1_500)).toBe("Oferta, 3,25 €/kg, Uva Negra, 0,5 cajas");
    expect(tile(product({}), 30_000)).toBe("3,25 €/kg, Uva Negra, 10 cajas");
  });

  it("reads the name first on a card without a photo, where it is drawn first", () => {
    expect(tile(product({ image_url: null, is_promo: true }), 0)).toBe("Uva Negra, oferta, 3,25 €/kg, Sin stock");
  });

  it("starts a transfer key with its two figures", () => {
    const shops = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
    const p = product({});
    const html = renderToStaticMarkup(createElement(StockTable, { products: [p], inventory: { [`2:${p.id}`]: 6_300 }, units: {}, notCurrent: {}, today: "2027-02-01", shopId: 1, shops, onRequestTransfer: () => {}, empty: "" }));
    expect(labels(html)).toContain("2,1 6,300 kg: pedir traspaso de Uva Negra desde Tienda 2, que tiene 2,1 cajas");
  });
});
