import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { StockTable } from "@/components/pos/StockTable";
import { TransferRequestModal } from "@/components/pos/TransferRequestModal";
import type { Product } from "@/lib/contracts";
import { buildDayClose } from "@/lib/day-close/build";
import { forecastLine } from "@/lib/forecast/messages";
import { forecastProduct, type ForecastInputRow } from "@/lib/forecast/advisor";
import { buildNightlyReport } from "@/lib/reports/nightly-report";
import { normalizeShops } from "@/lib/shops";
import { A, raw } from "../support/day-close-view";

/** A product stored with a 1 g crate (before the check): no screen counts it in crates. */

const BAD: Product = {
  id: "00000000-0000-4000-8000-0000000000aa",
  name: "Mora",
  category_bracket: "Fruta",
  image_url: null,
  default_crate_weight_grams: 1,
  current_retail_price_per_kg: 8,
  is_promo: false,
  is_active: true,
  updated_at: "2026-12-28T08:00:00Z",
};
const stockOf = { [`1:${BAD.id}`]: 2_000, [`2:${BAD.id}`]: 5_000 };

describe("a stock just under one crate", () => {
  it("is not said to be a whole one, here or in the other shops", () => {
    const product = { ...BAD, default_crate_weight_grams: 5_000 };
    const inventory = { [`1:${BAD.id}`]: 4_880, [`2:${BAD.id}`]: 4_990 };
    const table = renderToStaticMarkup(createElement(StockTable, { products: [product], inventory, units: {}, notCurrent: {}, today: "2027-02-01", shopId: 1, shops: normalizeShops([]), onRequestTransfer: () => {}, empty: "" }));
    expect(table).toContain("0,9");
    expect(table).not.toContain("1,0");
    const tile = renderToStaticMarkup(createElement(ProductGrid, { products: [product], inventory, units: {}, notCurrent: {}, today: "2027-02-01", shopId: 1, flashProductId: null, onSelect: () => {} }));
    expect(tile).toContain("0,9 cajas");
  });
});

describe("the two lists of «Más vendidos»", () => {
  it("are told apart by words before the second", () => {
    const second = { ...BAD, id: "00000000-0000-4000-8000-0000000000ab", name: "Apio" };
    const html = renderToStaticMarkup(createElement(ProductGrid, { products: [BAD, second], inventory: {}, units: {}, notCurrent: {}, today: "2027-02-01", shopId: 1, flashProductId: null, secondFrom: second.id, onSelect: () => {} }));
    expect(html.indexOf("También se venden")).toBeGreaterThan(html.indexOf("Mora"));
    expect(html.indexOf("También se venden")).toBeLessThan(html.indexOf("Apio"));
  });
});

describe("a bad stored crate weight", () => {
  it("leaves the till's tile without a crate count", () => {
    const html = renderToStaticMarkup(createElement(ProductGrid, { products: [BAD], inventory: stockOf, units: {}, notCurrent: {}, today: "2027-02-01", shopId: 1, flashProductId: null, onSelect: () => {} }));
    expect(html).toContain('aria-label="Mora, 8,00');
    expect(html).not.toMatch(/caja|2\.000|Queda/);
  });

  it("shows the other shops' stock in kilos, not crates", () => {
    const shops = normalizeShops([]);
    const html = renderToStaticMarkup(createElement(StockTable, { products: [BAD], inventory: stockOf, units: {}, notCurrent: {}, today: "2027-02-01", shopId: 1, shops, onRequestTransfer: () => {}, empty: "" }));
    expect(html).toContain("2,000 kg");
    expect(html).toContain("5,000 kg");
    expect(html).not.toMatch(/2\.000,0|5\.000,0| cajas disponibles/);
  });

  it("asks for no crates of it, and says why", () => {
    const props = { target: { product: BAD, fromShopId: 2 as const }, toShopId: 1 as const, shops: normalizeShops([]), available: { kind: "current" as const, quantity: { amount: 5_000, unit: "g" as const } }, today: "2027-02-01", onClose: () => {}, onDone: () => {} };
    const html = renderToStaticMarkup(createElement(TransferRequestModal, props));
    expect(html).toContain("El peso por caja de Mora está mal (0,001 kg)");
    expect(html).not.toContain("Cajas a pedir");
  });

  it("buys in the usual 10 kg crates, and says why", () => {
    const row: ForecastInputRow = {
      product_id: BAD.id,
      product_name: "Mora",
      category_bracket: "Fruta",
      default_crate_weight_grams: 1,
      grams_sold_7d: 4_900,
      open_days_7d: 7,
      current_stock_grams: 0,
      configured_baseline_crates: null,
      historical_baseline_crates: null,
    };
    const f = forecastProduct("2026-12-16", row, []);
    expect(f.recommended_crates).toBe(1);
    expect(f.reasons).toContainEqual({ kind: "bad_crate", grams: 1 });
    expect(forecastLine("es", { productName: "Mora", recommendedCrates: f.recommended_crates, baselineCrates: null, reasons: f.reasons })).toContain(
      "peso por caja mal (0,001 kg): cuento cajas de 10 kg",
    );
  });

  it("is not counted in crates in the day close", () => {
    const products = [{ id: A, name: "Limón", category_bracket: "Fruta", default_crate_weight_grams: 1 }];
    const view = buildDayClose("2027-02-01", normalizeShops([]), raw({ products }));
    expect(view.products.find((p) => p.id === A)?.crateSize).toBeNull();
  });

  it("is not counted in crates in the 21:30 report", () => {
    const report = buildNightlyReport({
      date: "2026-12-28",
      priceMismatches: [],
      shops: normalizeShops([]),
      sales: [{ product_id: BAD.id, product_name: "Mora", category_bracket: "Fruta", shop_id: 1, grams_sold: 1_000, revenue: 8, cost_eur: 4, gross_margin_eur: 3, lines_without_cost: 0, cost_known_revenue: 8 }],
      daily: [],
      spoilage: [],
      inventory: [{ shop_id: 1, product_id: BAD.id, remaining_grams: 2_000, default_crate_weight_grams: 1 }],
    });
    expect(report.products[0].stock_crates).toBeNull();
  });
});
