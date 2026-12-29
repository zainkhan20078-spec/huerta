import { describe, expect, it } from "vitest";
import { INVENTORY_ID_CHUNK, INVENTORY_PAGE_ROWS, loadNightlyInputs, type NightlyInputs } from "@/lib/reports/nightly-data";
import { formatNightlyReport } from "@/lib/reports/nightly-format";
import { buildNightlyReport } from "@/lib/reports/nightly-report";
import { DbError } from "@/lib/supabase/read";
import { createFakeSupabase, opArgs } from "./support/fakes";

const TOMATE = "11111111-1111-4111-8111-111111111111";
const UVA = "22222222-2222-4222-8222-222222222222";
const NBSP = " ";

const fixture: NightlyInputs = {
  date: "2026-12-16",
  priceMismatches: [],
  shops: [
    { id: 1, name: "Shop 1" },
    { id: 2, name: "Shop 2" },
    { id: 3, name: "Shop 3" },
  ],
  sales: [
    { product_id: TOMATE, product_name: "Tomate Daniela", category_bracket: "Hortaliza", shop_id: 1, grams_sold: 12345, revenue: 45.67, cost_eur: 30, gross_margin_eur: 15.67, lines_without_cost: 0, cost_known_revenue: 45.67 },
    { product_id: TOMATE, product_name: "Tomate Daniela", category_bracket: "Hortaliza", shop_id: 3, grams_sold: 3210, revenue: 10, cost_eur: 6, gross_margin_eur: 4, lines_without_cost: 0, cost_known_revenue: 10 },
    // Two Uva lines in shop 2 have no cost snapshot at all.
    { product_id: UVA, product_name: "Uva Blanca", category_bracket: "Fruta", shop_id: 2, grams_sold: 1005, revenue: 3.02, cost_eur: 0, gross_margin_eur: 0, lines_without_cost: 2, cost_known_revenue: 0 },
    { product_id: UVA, product_name: "Uva Blanca", category_bracket: "Fruta", shop_id: 1, grams_sold: 500, revenue: 1.5, cost_eur: 1, gross_margin_eur: 0.5, lines_without_cost: 0, cost_known_revenue: 1.5 },
  ],
  inventory: [
    { shop_id: 1, product_id: TOMATE, remaining_grams: 20000, default_crate_weight_grams: 10000 },
    { shop_id: 2, product_id: TOMATE, remaining_grams: -500, default_crate_weight_grams: 10000 },
    { shop_id: 3, product_id: TOMATE, remaining_grams: 22000, default_crate_weight_grams: 10000 },
    { shop_id: 1, product_id: UVA, remaining_grams: 5000, default_crate_weight_grams: 5000 },
  ],
  daily: [
    { shop_id: 1, tickets: 10, line_items: 12, revenue: 47.17, avg_basket: 4.72, gross_margin_eur: 16.17 },
    { shop_id: 2, tickets: 2, line_items: 2, revenue: 3.02, avg_basket: 1.51, gross_margin_eur: 0 },
    { shop_id: 3, tickets: 3, line_items: 3, revenue: 10, avg_basket: 3.33, gross_margin_eur: 4 },
  ],
  spoilage: [],
};

const LECHUGA = "33333333-3333-4333-8333-333333333333";

const withSpoilage: NightlyInputs = {
  ...fixture,
  spoilage: [
    { shop_id: 3, product_id: UVA, product_name: "Uva Blanca", grams: 300 },
    { shop_id: 1, product_id: TOMATE, product_name: "Tomate Daniela", grams: 500 },
    { shop_id: 1, product_id: LECHUGA, product_name: "Lechuga", grams: 1250 },
  ],
};

describe("buildNightlyReport", () => {
  const report = buildNightlyReport(fixture);

  it("lists each product sold with exact grams and € per shop (zeros included), by revenue", () => {
    expect(report.products.map((p) => p.product_name)).toEqual(["Tomate Daniela", "Uva Blanca"]);
    const tomate = report.products[0];
    expect(tomate.by_shop).toEqual([
      { shop_id: 1, grams_sold: 12345, revenue: 45.67 },
      { shop_id: 2, grams_sold: 0, revenue: 0 },
      { shop_id: 3, grams_sold: 3210, revenue: 10 },
    ]);
    expect(tomate.total_grams).toBe(15555);
    expect(tomate.total_revenue).toBe(55.67);
  });

  it("reports unsold stock across shops, clamping negative balances", () => {
    expect(report.products[0].stock_grams).toBe(42000);
    expect(report.products[0].stock_crates).toBe(4.2);
    expect(report.products[1].stock_grams).toBe(5000);
    expect(report.products[1].stock_crates).toBe(1);
  });

  it("computes per-shop revenue, margin and margin % over cost-known revenue only", () => {
    const [s1, s2, s3] = report.shop_totals;
    expect(s1).toMatchObject({ shop_name: "Shop 1", revenue: 47.17, gross_margin_eur: 16.17, cost_known_revenue: 47.17, margin_percent: 34.3, tickets: 10, avg_basket: 4.72 });
    // Shop 2 sold only uncosted lines: margin % is unknown, not 100 % or 0 %.
    expect(s2).toMatchObject({ revenue: 3.02, cost_known_revenue: 0, margin_percent: null, lines_without_cost: 2, tickets: 2, avg_basket: 1.51 });
    expect(s3).toMatchObject({ revenue: 10, gross_margin_eur: 4, margin_percent: 40, tickets: 3, avg_basket: 3.33 });
  });

  it("computes combined totals", () => {
    expect(report.combined).toEqual({
      grams_sold: 17060,
      revenue: 60.19,
      cost_known_revenue: 57.17,
      gross_margin_eur: 20.17,
      margin_percent: 35.3,
      lines_without_cost: 2,
      tickets: 15,
      line_items: 17,
      avg_basket: 4.01,
    });
  });

  it("uses cost_known_revenue as the margin base when only some lines lack a cost", () => {
    const r = buildNightlyReport({
      ...fixture,
      sales: [
        { product_id: UVA, product_name: "Uva Blanca", category_bracket: "Fruta", shop_id: 1, grams_sold: 2000, revenue: 5, cost_eur: 2, gross_margin_eur: 1, lines_without_cost: 1, cost_known_revenue: 3 },
      ],
      daily: [{ shop_id: 1, tickets: 2, line_items: 2, revenue: 5, avg_basket: 2.5, gross_margin_eur: 1 }],
    });
    expect(r.shop_totals[0]).toMatchObject({ revenue: 5, cost_known_revenue: 3, gross_margin_eur: 1, margin_percent: 33.3, lines_without_cost: 1 });
  });

  it("reports the §S7 per-shop margin (rounded once per day and shop), not a sum of per-product rounded margins", () => {
    // Shop 1: two products, one 250 g line each at 2.00 €/kg with cost 1.50 €/kg (exact margin 0.125 € each).
    // report_sales_by_product_shop rounds per product: cost 0.38, margin 0.13 (0.38 + 0.13 = 0.51 > the 0.50 sold).
    // daily_shop_sales (§S7) rounds once: round(0.25, 2) = 0.25.
    const line = { category_bracket: "Fruta", shop_id: 1, grams_sold: 250, revenue: 0.5, cost_eur: 0.38, gross_margin_eur: 0.13, lines_without_cost: 0, cost_known_revenue: 0.5 };
    const r = buildNightlyReport({
      ...fixture,
      sales: [
        { ...line, product_id: TOMATE, product_name: "Tomate Daniela" },
        { ...line, product_id: UVA, product_name: "Uva Blanca" },
      ],
      daily: [{ shop_id: 1, tickets: 2, line_items: 2, revenue: 1, avg_basket: 0.5, gross_margin_eur: 0.25 }],
    });
    expect(r.shop_totals[0]).toMatchObject({ revenue: 1, cost_known_revenue: 1, gross_margin_eur: 0.25, margin_percent: 25 });
    expect(r.combined).toMatchObject({ revenue: 1, cost_known_revenue: 1, gross_margin_eur: 0.25, margin_percent: 25 });
  });

  it("makes the combined margin the sum of the per-shop margins shown above it", () => {
    const r = buildNightlyReport({
      ...fixture,
      daily: fixture.daily.map((d) => (d.shop_id === 3 ? { ...d, gross_margin_eur: 3.99 } : d)),
    });
    expect(r.shop_totals.map((s) => s.gross_margin_eur)).toEqual([16.17, 0, 3.99]);
    expect(r.combined.gross_margin_eur).toBe(20.16);
  });

  it("falls back to the product rows for a shop without a daily_shop_sales row", () => {
    const r = buildNightlyReport({ ...fixture, daily: fixture.daily.filter((d) => d.shop_id !== 3) });
    expect(r.shop_totals[2]).toMatchObject({ shop_id: 3, gross_margin_eur: 4, tickets: 0 });
  });

  it("groups merma by shop (by id) and product (by name), summing duplicates and skipping non-positive rows", () => {
    expect(report.spoilage).toEqual([]);
    const r = buildNightlyReport({
      ...withSpoilage,
      spoilage: [
        ...withSpoilage.spoilage,
        { shop_id: 1, product_id: LECHUGA, product_name: "Lechuga", grams: 250 },
        { shop_id: 2, product_id: UVA, product_name: "Uva Blanca", grams: 0 },
        { shop_id: 9, product_id: UVA, product_name: "Uva Blanca", grams: 100 },
      ],
    });
    expect(r.spoilage).toEqual([
      {
        shop_id: 1,
        shop_name: "Shop 1",
        items: [
          { product_id: LECHUGA, product_name: "Lechuga", grams: 1500 },
          { product_id: TOMATE, product_name: "Tomate Daniela", grams: 500 },
        ],
        total_grams: 2000,
      },
      { shop_id: 3, shop_name: "Shop 3", items: [{ product_id: UVA, product_name: "Uva Blanca", grams: 300 }], total_grams: 300 },
      { shop_id: 9, shop_name: "Shop 9", items: [{ product_id: UVA, product_name: "Uva Blanca", grams: 100 }], total_grams: 100 },
    ]);
  });
});

describe("formatNightlyReport", () => {
  const report = buildNightlyReport(fixture);

  it("renders a scannable Spanish message with aligned blocks", () => {
    const text = formatNightlyReport(report, { locale: "es", style: "plain" });
    expect(text.startsWith("Cierre 16/12/2026\n\n")).toBe(true);
    expect(text).toContain(
      [
        "Tomate Daniela",
        `Shop 1           12,345 kg    45,67${NBSP}€`,
        `Shop 2            0,000 kg     0,00${NBSP}€`,
        `Shop 3            3,210 kg    10,00${NBSP}€`,
        `Total 3 tiendas  15,555 kg    55,67${NBSP}€`,
        "Sin vender       42,000 kg  4,2 cajas",
      ].join("\n"),
    );
    expect(text).toContain(
      [
        "Shop 1",
        `Ventas        47,17${NBSP}€`,
        `Margen bruto  16,17${NBSP}€`,
        "Margen %       34,3 %",
        "Tickets            10",
        `Ticket medio   4,72${NBSP}€`,
      ].join("\n"),
    );
    expect(text).toContain("Margen %         s/d\nTickets            2");
    expect(text).toContain("Margen %       40,0 %");
    expect(text).toContain("2 líneas sin coste (fuera del margen)");
    expect(text).toContain("Margen %         35,3 %");
    expect(text).toContain("Vendido       17,060 kg");
    // Order: products, then per shop, then combined totals.
    expect(text.indexOf("Por tienda")).toBeGreaterThan(text.indexOf("Uva Blanca"));
    expect(text.lastIndexOf("Total 3 tiendas")).toBeGreaterThan(text.indexOf("Por tienda"));
  });

  it("renders English labels and number format", () => {
    const text = formatNightlyReport(report, { locale: "en", style: "plain" });
    expect(text.startsWith("Closing report 16/12/2026")).toBe(true);
    expect(text).toContain("3-shop total");
    expect(text).toContain("12.345 kg");
    expect(text).toContain("€45.67");
    expect(text).toContain("4.2 crates");
  });

  it("uses <pre> blocks and escapes names for Telegram", () => {
    const r = buildNightlyReport({ ...fixture, sales: [{ ...fixture.sales[0], product_name: "Tomate <Raf> & Co" }] });
    const text = formatNightlyReport(r, { locale: "es", style: "telegram-html" });
    expect(text).toContain("<b>Cierre 16/12/2026</b>");
    expect(text).toContain("<b>Tomate &lt;Raf&gt; &amp; Co</b>\n<pre>Shop 1 ");
    expect(text.split("<pre>").length).toBe(text.split("</pre>").length);
  });

  it("says so when nothing was sold", () => {
    const r = buildNightlyReport({ ...fixture, sales: [], daily: [] });
    expect(formatNightlyReport(r, { locale: "es", style: "plain" })).toBe("Cierre 16/12/2026\n\nSin ventas hoy.");
  });

  it("has no Merma section when nothing was written off", () => {
    expect(formatNightlyReport(report, { locale: "es", style: "plain" })).not.toContain("Merma");
    expect(formatNightlyReport(report, { locale: "en", style: "plain" })).not.toContain("Spoilage");
  });

  it("ends with a Merma section per shop (product + kg), in Spanish", () => {
    const text = formatNightlyReport(buildNightlyReport(withSpoilage), { locale: "es", style: "plain" });
    expect(text.endsWith(["Merma", "Shop 1\nLechuga         1,250 kg\nTomate Daniela  0,500 kg", "Shop 3\nUva Blanca  0,300 kg"].join("\n\n"))).toBe(true);
    expect(text.indexOf("Merma")).toBeGreaterThan(text.lastIndexOf("Total 3 tiendas"));
  });

  it("renders the Merma section in English and escapes it for Telegram", () => {
    const en = formatNightlyReport(buildNightlyReport(withSpoilage), { locale: "en", style: "plain" });
    expect(en.endsWith(["Spoilage", "Shop 1\nLechuga         1.250 kg\nTomate Daniela  0.500 kg", "Shop 3\nUva Blanca  0.300 kg"].join("\n\n"))).toBe(true);

    const r = buildNightlyReport({ ...withSpoilage, spoilage: [{ shop_id: 1, product_id: LECHUGA, product_name: "Lechuga <Iceberg> & Co", grams: 1250 }] });
    const html = formatNightlyReport(r, { locale: "es", style: "telegram-html" });
    expect(html.endsWith("<b>Merma</b>\n\n<b>Shop 1</b>\n<pre>Lechuga &lt;Iceberg&gt; &amp; Co  1,250 kg</pre>")).toBe(true);
    expect(html.split("<pre>").length).toBe(html.split("</pre>").length);
  });

  it("still lists merma on a day without sales", () => {
    const r = buildNightlyReport({ ...withSpoilage, sales: [], daily: [], spoilage: [withSpoilage.spoilage[0]] });
    expect(formatNightlyReport(r, { locale: "es", style: "plain" })).toBe("Cierre 16/12/2026\n\nSin ventas hoy.\n\nMerma\n\nShop 3\nUva Blanca  0,300 kg");
  });
});

describe("shops whose figures are not known", () => {
  const noShop3: NightlyInputs = { ...fixture, sales: fixture.sales.filter((r) => r.shop_id !== 3), daily: fixture.daily.filter((d) => d.shop_id !== 3) };
  const text = (inputs: NightlyInputs) => formatNightlyReport(buildNightlyReport(inputs), { locale: "es", style: "plain" });

  it("reads a shop with its till off as unknown, not as 0 €, and names the shops the total adds up", () => {
    const message = text({ ...noShop3, unknownShops: [3] });
    expect(message).toContain("Shop 3\nSin caja: no se sabe lo que vendió.");
    // Decision 74: it is in no product block, and nothing it holds is "Sin vender".
    expect(message).not.toMatch(/\nShop 3 +(s\/d|0,000 kg)/);
    expect(message).toMatch(/Sin vender \(Shop 1 y Shop 2\) +20,000 kg/);
    expect(message).toContain("Total Shop 1 y Shop 2");
    expect(message).not.toContain("Total 3 tiendas");
  });

  it("does not say nothing was sold when a shop's sales are not known", () => {
    expect(text({ ...fixture, sales: [], daily: [], unknownShops: [3] })).toBe(
      "Cierre 16/12/2026\n\nShop 1 y Shop 2: sin ventas hoy.\n\nShop 3: sin caja, no se sabe lo que vendió.",
    );
  });

  it("notes a till switched off for part of the day", () => {
    expect(text({ ...fixture, partDayShops: [1] })).toContain("La caja estuvo apagada parte del día: faltan ventas.");
  });

  it("leaves unknown stock out of \"Sin vender\" and says which shops it counts", () => {
    const report = buildNightlyReport({ ...fixture, unknownStock: [{ shop_id: 3, product_id: TOMATE }] });
    expect(report.products[0]).toMatchObject({ stock_grams: 20_000, stock_shops: [1, 2] });
    expect(formatNightlyReport(report, { locale: "es", style: "plain" })).toMatch(/Sin vender \(Shop 1 y Shop 2\) +20,000 kg/);
    const none = buildNightlyReport({ ...fixture, unknownStock: [1, 2, 3].map((shop_id) => ({ shop_id, product_id: TOMATE })) });
    expect(none.products[0].stock_grams).toBeNull();
    expect(formatNightlyReport(none, { locale: "es", style: "plain" })).toMatch(/Sin vender +s\/d/);
  });
});

describe("price mismatches in the nightly report", () => {
  const withMismatches: NightlyInputs = {
    ...fixture,
    priceMismatches: [
      { shop_id: 1, product_id: TOMATE, product_name: "Tomate Daniela", sold_price_per_kg: 2.5, list_price_per_kg: 3, lines: 2 },
      { shop_id: 3, product_id: UVA, product_name: "Uva Blanca", sold_price_per_kg: 3.2, list_price_per_kg: 3, lines: 1 },
    ],
  };

  it("adds one block per shop with product, sold price, list price and line count", () => {
    const text = formatNightlyReport(buildNightlyReport(withMismatches), { locale: "es", style: "plain" });
    const section = text.slice(text.indexOf("Precios distintos a la lista"));
    expect(section.replaceAll(NBSP, " ").split("\n\n")).toEqual([
      "Precios distintos a la lista (€/kg)",
      "Shop 1\nTomate Daniela  2,50 €  lista 3,00 €  ×2",
      "Shop 3\nUva Blanca  3,20 €  lista 3,00 €  ×1",
    ]);
  });

  it("says nothing when every line was sold at the list price", () => {
    expect(formatNightlyReport(buildNightlyReport(fixture), { locale: "es", style: "plain" })).not.toContain("Precios distintos");
  });
});

// ---------------------------------------------------------------------------
// loadNightlyInputs
// ---------------------------------------------------------------------------

const INVENTORY_COLUMNS = "shop_id, product_id, remaining_grams, default_crate_weight_grams";

/** Deterministic uuid for product n (n < 10^12). */
function pid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function saleRow(productId: string, shopId = 1) {
  return { ...fixture.sales[0], product_id: productId, product_name: `P ${productId.slice(-4)}`, shop_id: shopId };
}

/** Rows as product_day_sales() answers them, and each shop's day as shop_day_sales() does. */
const soldRow = (r: object) => ({ category_bracket: "Hortaliza", sold_by: "weight", units_sold: null, till_grams: null, till_units: null, till_revenue: null, ...r });
const shopDay = (shop_id: number, over: object = {}) => ({
  shop_id, day: "2026-12-16", state: "detail", opening: "open", today: true, first_record: "2026-12-01", part_day: false, sells_on: "till", revenue: 10, tickets: 1, booking_id: null,
  covers_from: null, covers_to: null, scale_unused: false, lines: 1, gross_margin_eur: 3, margin: 3, cost_known_revenue: 10, lines_without_cost: 0, ...over,
});

function okHandlers(overrides: { sales?: unknown[]; spoilage?: unknown[] } = {}) {
  return {
    product_day_sales: () => ({ data: (overrides.sales ?? [fixture.sales[0]]).map((r) => soldRow(r as object)), error: null }),
    shop_day_sales: () => ({ data: [1, 2, 3].map((id) => shopDay(id)), error: null }),
    closing_overview: () => ({ data: { day: "2026-12-16", shops: [] }, error: null }),
    daily_spoilage: () => ({ data: overrides.spoilage ?? [], error: null }),
    daily_price_mismatches: () => ({ data: [], error: null }),
    stock_currency: () => ({ data: { shops: [], since: [] }, error: null }),
  };
}

const shopsOk = () => ({ data: [{ id: 1, name: "Shop 1", closed_weekdays: null }], error: null });
/** What says which sales and stock are not known: nothing, here. */
const nothingUnknown = {
  feature_settings: () => ({ data: [], error: null }),
  feature_setting_changes: () => ({ data: [], error: null }),
  shop_closed_days: () => ({ data: [], error: null }),
  calendar_events: () => ({ data: [], error: null }),
};

describe("loadNightlyInputs", () => {
  it("Zod-parses the RPC/view rows, always lists the 3 shops and reads stock only for the products sold", async () => {
    const fake = createFakeSupabase({
      rpc: {
        product_day_sales: () => ({
          data: [soldRow({ ...fixture.sales[0], revenue: "45.67", grams_sold: "12345", cost_known_revenue: "45.67" }), soldRow(fixture.sales[1])],
          error: null,
        }),
        shop_day_sales: () => ({ data: [shopDay(1, { revenue: "47.17", margin: "16.1712345" }), shopDay(2), shopDay(3, { state: "total", tickets: null, revenue: 90 })], error: null }),
        closing_overview: () => ({ data: { day: "2026-12-16", shops: [] }, error: null }),
        daily_spoilage: () => ({
          data: [
            { shop_id: 1, product_id: LECHUGA, product_name: "Lechuga", grams: "1250" },
            { shop_id: 2, product_id: UVA, product_name: "Uva Blanca", grams: 0 },
          ],
          error: null,
        }),
        daily_price_mismatches: () => ({
          data: [{ shop_id: 1, product_id: LECHUGA, product_name: "Lechuga", sold_price_per_kg: "2.50", list_price_per_kg: 3, lines: "2" }],
          error: null,
        }),
        stock_currency: () => ({ data: { shops: [], since: [] }, error: null }),
      },
      from: {
        ...nothingUnknown,
        v_shop_live_inventory: () => ({
          data: [
            { shop_id: 1, product_id: TOMATE, remaining_grams: 20000, default_crate_weight_grams: 10000 },
            { shop_id: null, product_id: null, remaining_grams: null, default_crate_weight_grams: null },
          ],
          error: null,
          count: 2,
        }),
        shops: () => ({
          data: [
            { id: 1, name: "Shop 1", closed_weekdays: null },
            { id: 4, name: "Otra", closed_weekdays: null },
          ],
          error: null,
        }),
      },
    });
    const inputs = await loadNightlyInputs(fake.client, "2026-12-16");
    expect(fake.rpcCalls).toEqual([
      { name: "product_day_sales", args: { p_day: "2026-12-16" } },
      { name: "shop_day_sales", args: { p_from: "2026-12-16", p_to: "2026-12-16" } },
      { name: "daily_spoilage", args: { p_day: "2026-12-16" } },
      { name: "closing_overview", args: { p_day: "2026-12-16" } },
      { name: "daily_price_mismatches", args: { p_day: "2026-12-16" } },
      { name: "stock_currency", args: { p_day: "2026-12-16" } },
    ]);
    // Shop 3 gave only its total: none of its products is told.
    expect(inputs.sales).toHaveLength(1);
    expect(inputs.unknownShops).toEqual([3]);
    expect(inputs.sales[0]).toMatchObject({ revenue: 45.67, grams_sold: 12345, cost_known_revenue: 45.67 });
    expect(inputs.inventory).toEqual([{ shop_id: 1, product_id: TOMATE, remaining_grams: 20000, default_crate_weight_grams: 10000 }]);
    // Shops 1..3 with their configured names; ids outside 1..3 are not shops of the app.
    expect(inputs.shops).toEqual([
      { id: 1, name: "Shop 1" },
      { id: 2, name: "Shop 2" },
      { id: 3, name: "Shop 3" },
    ]);
    expect(inputs.spoilage).toEqual([{ shop_id: 1, product_id: LECHUGA, product_name: "Lechuga", grams: 1250 }]);
    expect(inputs.priceMismatches).toEqual([{ shop_id: 1, product_id: LECHUGA, product_name: "Lechuga", sold_price_per_kg: 2.5, list_price_per_kg: 3, lines: 2 }]);

    // One bounded, ordered, counted and paginated inventory read for the (deduplicated) sold ids.
    const inv = fake.queries.filter((q) => q.table === "v_shop_live_inventory");
    expect(inv).toHaveLength(1);
    expect(opArgs(inv[0], "select")).toEqual([INVENTORY_COLUMNS, { count: "exact" }]);
    expect(opArgs(inv[0], "in")).toEqual(["product_id", [TOMATE]]);
    expect(inv[0].ops.filter((o) => o.op === "order").map((o) => o.args[0])).toEqual(["product_id", "shop_id"]);
    expect(opArgs(inv[0], "range")).toEqual([0, INVENTORY_PAGE_ROWS - 1]);
  });

  it("does not read the inventory view at all on a day without sales", async () => {
    const fake = createFakeSupabase({ rpc: okHandlers({ sales: [] }), from: { ...nothingUnknown, shops: shopsOk } });
    const inputs = await loadNightlyInputs(fake.client, "2026-12-16");
    expect(inputs.inventory).toEqual([]);
    expect(fake.queries.map((q) => q.table)).not.toContain("v_shop_live_inventory");
  });

  it("pages through the view until the exact count is reached, even when the server caps pages below the requested size", async () => {
    // 5 view rows for 2 sold products; the server returns at most 2 rows per request (max_rows < page size).
    const all = [1, 2, 3].flatMap((shop) => [pid(1), pid(2)].map((p) => ({ shop_id: shop, product_id: p, remaining_grams: 1000 * shop, default_crate_weight_grams: 5000 }))).slice(0, 5);
    const fake = createFakeSupabase({
      rpc: okHandlers({ sales: [saleRow(pid(1)), saleRow(pid(2)), saleRow(pid(1), 2)] }),
      from: {
        ...nothingUnknown,
        shops: shopsOk,
        v_shop_live_inventory: (q) => {
          const [from] = (opArgs(q, "range") ?? [0]) as [number];
          return { data: all.slice(from, from + 2), error: null, count: all.length };
        },
      },
    });
    const inputs = await loadNightlyInputs(fake.client, "2026-12-16");
    expect(inputs.inventory).toHaveLength(5);
    const ranges = fake.queries.filter((q) => q.table === "v_shop_live_inventory").map((q) => opArgs(q, "range"));
    expect(ranges).toEqual([
      [0, INVENTORY_PAGE_ROWS - 1],
      [2, INVENTORY_PAGE_ROWS + 1],
      [4, INVENTORY_PAGE_ROWS + 3],
    ]);
  });

  it("stops at the first empty page when the server sends no count", async () => {
    const fake = createFakeSupabase({
      rpc: okHandlers({ sales: [saleRow(pid(1))] }),
      from: {
        ...nothingUnknown,
        shops: shopsOk,
        v_shop_live_inventory: (q) => {
          const [from] = (opArgs(q, "range") ?? [0]) as [number];
          return { data: from === 0 ? [{ shop_id: 1, product_id: pid(1), remaining_grams: 1, default_crate_weight_grams: 1 }] : [], error: null };
        },
      },
    });
    const inputs = await loadNightlyInputs(fake.client, "2026-12-16");
    expect(inputs.inventory).toHaveLength(1);
    expect(fake.queries.filter((q) => q.table === "v_shop_live_inventory")).toHaveLength(2);
  });

  it("splits many sold products into id chunks so no request carries an unbounded in-list", async () => {
    const sold = Array.from({ length: 250 }, (_, i) => pid(i + 1));
    const fake = createFakeSupabase({
      rpc: okHandlers({ sales: sold.map((id) => saleRow(id)) }),
      from: {
        ...nothingUnknown,
        shops: shopsOk,
        v_shop_live_inventory: (q) => {
          const ids = (opArgs(q, "in")?.[1] ?? []) as string[];
          const data = ids.map((id) => ({ shop_id: 1, product_id: id, remaining_grams: 100, default_crate_weight_grams: 1000 }));
          return { data, error: null, count: data.length };
        },
      },
    });
    const inputs = await loadNightlyInputs(fake.client, "2026-12-16");
    const lists = fake.queries.filter((q) => q.table === "v_shop_live_inventory").map((q) => (opArgs(q, "in")?.[1] ?? []) as string[]);
    expect(lists.map((l) => l.length)).toEqual([INVENTORY_ID_CHUNK, INVENTORY_ID_CHUNK, 50]);
    expect(lists.flat().sort()).toEqual(sold);
    expect(inputs.inventory).toHaveLength(250);
    // Every sold product gets its stock in the report.
    const r = buildNightlyReport({ ...inputs, shops: [{ id: 1, name: "Shop 1" }] });
    expect(r.products.every((p) => p.stock_grams === 100)).toBe(true);
  });

  it("throws DbError on RPC / view errors and on unexpected shapes", async () => {
    const failing = createFakeSupabase({
      rpc: { ...okHandlers(), product_day_sales: () => ({ data: null, error: { message: "function does not exist" } }) },
      from: { v_shop_live_inventory: () => ({ data: [], error: null }), shops: () => ({ data: [], error: null }) },
    });
    await expect(loadNightlyInputs(failing.client, "2026-12-16")).rejects.toThrow(new DbError("rpc:product_day_sales", { message: "function does not exist" }));

    const malformed = createFakeSupabase({
      rpc: { ...okHandlers(), product_day_sales: () => ({ data: [{ product_id: "x" }], error: null }) },
      from: { v_shop_live_inventory: () => ({ data: [], error: null }), shops: () => ({ data: [], error: null }) },
    });
    await expect(loadNightlyInputs(malformed.client, "2026-12-16")).rejects.toThrow(/^rpc:product_day_sales: unexpected shape \(0\.product_id:invalid_format/);

    const noCostKnown = createFakeSupabase({
      rpc: { ...okHandlers(), product_day_sales: () => ({ data: [soldRow({ ...fixture.sales[0], cost_known_revenue: undefined })], error: null }) },
      from: { v_shop_live_inventory: () => ({ data: [], error: null, count: 0 }), shops: shopsOk },
    });
    await expect(loadNightlyInputs(noCostKnown.client, "2026-12-16")).rejects.toThrow(/^rpc:product_day_sales: unexpected shape \(0\.cost_known_revenue:/);

    const spoilageDown = createFakeSupabase({
      rpc: { ...okHandlers(), daily_spoilage: () => ({ data: null, error: { message: "connection reset" } }) },
      from: { v_shop_live_inventory: () => ({ data: [], error: null }), shops: shopsOk },
    });
    await expect(loadNightlyInputs(spoilageDown.client, "2026-12-16")).rejects.toThrow(new DbError("rpc:daily_spoilage", { message: "connection reset" }));

    const shopsDown = createFakeSupabase({ rpc: okHandlers(), from: { shops: () => ({ data: null, error: { message: "timeout" } }) } });
    await expect(loadNightlyInputs(shopsDown.client, "2026-12-16")).rejects.toThrow(new DbError("shops", { message: "timeout" }));

    const inventoryDown = createFakeSupabase({
      rpc: okHandlers(),
      from: { v_shop_live_inventory: () => ({ data: null, error: { message: "timeout" } }), shops: shopsOk },
    });
    await expect(loadNightlyInputs(inventoryDown.client, "2026-12-16")).rejects.toThrow(new DbError("v_shop_live_inventory", { message: "timeout" }));
  });
});
