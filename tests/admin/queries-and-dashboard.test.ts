import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildDashboardDays, marginPercent, summarizeSales, zeroSales } from "@/lib/admin/dashboard";
import { OPEN_PUBLISHED_WINDOW_DAYS } from "@/lib/admin/drafts";
import {
  DailySalesRowSchema,
  DraftRowSchema,
  mapDailySalesRows,
  mapDraftRow,
  mapPendingTransferRows,
  openPublishedLines,
  openPublishedSince,
  PendingTransferRowSchema,
} from "@/lib/admin/query-parsers";
import { demoRequestedBy } from "@/lib/public-demo/config";
import { uuid } from "./fixtures";

describe("draft row parsing", () => {
  const lineId = uuid();
  const raw = {
    id: lineId,
    invoice_id: uuid(),
    product_id: uuid(),
    raw_product_name: "TOMATE DANIELA CAT I",
    brand_name: "Huerta Sol",
    crates_bought: 10,
    crates_unloaded: 6,
    total_weight_grams: 60000,
    weight_per_crate_grams: "6000",
    cost_per_kg: "1.2345",
    markup_percent: 35,
    final_retail_price_per_kg: "1.67",
    is_promo: false,
    proposed_image_url: null,
    needs_review: true,
    status: "draft",
    created_at: "2026-12-16T06:00:00+00:00",
    products: { name: "Tomate Daniela", category_bracket: "Hortaliza", image_url: null, current_retail_price_per_kg: 2.5, is_active: true },
    suppliers: [{ name: "Frutas Ebro SL" }],
    invoices: { invoice_number: "A-100", invoice_date: "2026-12-16", source: "ai" },
    unloading_events: [
      { id: uuid(), shop_id: 2, confirmed_crates: 2, ai_detected_crates: 3, created_at: "2026-12-16T09:00:00+00:00", posted_to_ledger_at: null },
      { id: uuid(), shop_id: 1, confirmed_crates: 4, ai_detected_crates: null, created_at: "2026-12-16T08:00:00+00:00", posted_to_ledger_at: "2026-12-16T10:00:00+00:00" },
    ],
  };

  it("maps a PostgREST row (numeric strings, array embeds) to the DTO", () => {
    const dto = mapDraftRow(DraftRowSchema.parse(raw));
    expect(dto).toMatchObject({
      invoice_line_id: lineId,
      product_name: "Tomate Daniela",
      category_bracket: "Hortaliza",
      supplier_name: "Frutas Ebro SL",
      invoice_number: "A-100",
      cost_per_kg: 1.2345,
      final_retail_price_per_kg: 1.67,
      weight_per_crate_grams: 6000,
      needs_review: true,
      crates_by_shop: { 1: 4, 2: 2, 3: 0 },
    });
    expect(dto.events.map((e) => [e.shop_id, e.posted])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it("tolerates manual lines without supplier/invoice embeds and events", () => {
    const dto = mapDraftRow(DraftRowSchema.parse({ ...raw, suppliers: null, invoices: null, unloading_events: null }));
    expect(dto).toMatchObject({ supplier_name: null, invoice_number: null, invoice_date: "2026-12-16", events: [], crates_by_shop: { 1: 0, 2: 0, 3: 0 } });
  });

  it("rejects rows that break the contract", () => {
    expect(DraftRowSchema.safeParse({ ...raw, products: { ...raw.products, category_bracket: "Pescado" } }).success).toBe(false);
    expect(DraftRowSchema.safeParse({ ...raw, cost_per_kg: "1,23" }).success).toBe(false);
    expect(DraftRowSchema.safeParse({ ...raw, products: null }).success).toBe(false);
    expect(DraftRowSchema.safeParse({ ...raw, status: "archived" }).success).toBe(false);
  });

  it("keeps only published lines that still have crates on the van", () => {
    const open = mapDraftRow(DraftRowSchema.parse({ ...raw, id: uuid(), status: "published" }));
    const full = mapDraftRow(DraftRowSchema.parse({ ...raw, id: uuid(), status: "published", crates_unloaded: 10 }));
    const draft = mapDraftRow(DraftRowSchema.parse(raw));
    expect(open.status).toBe("published");
    expect(openPublishedLines([open, full, draft]).map((l) => l.invoice_line_id)).toEqual([open.invoice_line_id]);
  });

  it("bounds open published lines by OPEN_PUBLISHED_WINDOW_DAYS", () => {
    expect(OPEN_PUBLISHED_WINDOW_DAYS).toBe(7);
    expect(openPublishedSince(new Date("2026-12-16T10:00:00.000Z"))).toBe("2026-12-09T10:00:00.000Z");
  });
});

describe("sales and transfer rows", () => {
  it("drops shops outside 1..3, coerces numerics and ignores line_items (not shown to the owner)", () => {
    const rows = z.array(DailySalesRowSchema).parse([
      { day: "2026-12-16", shop_id: 1, tickets: 10, line_items: 25, revenue: "123.45", avg_basket: 12.35, gross_margin_eur: null },
      { day: "2026-12-16", shop_id: 4, tickets: 1, line_items: 1, revenue: 1, avg_basket: 1, gross_margin_eur: 1 },
    ]);
    expect(mapDailySalesRows(rows)).toEqual([{ day: "2026-12-16", shop_id: 1, tickets: 10, revenue: 123.45, avg_basket: 12.35, gross_margin_eur: 0 }]);
  });

  it("rejects database values that are not numbers instead of reading them as 0", () => {
    const row = { day: "2026-12-16", shop_id: 1, tickets: 10, revenue: 1, avg_basket: 1, gross_margin_eur: 1 };
    expect(DailySalesRowSchema.safeParse({ ...row, revenue: null }).success).toBe(false);
    expect(DailySalesRowSchema.safeParse({ ...row, tickets: "" }).success).toBe(false);
    expect(DailySalesRowSchema.safeParse({ ...row, tickets: 1.5 }).success).toBe(false);
  });

  it("maps pending transfers with product names", () => {
    const id = uuid();
    const rows = z.array(PendingTransferRowSchema).parse([
      { id, from_shop_id: 3, to_shop_id: 1, product_id: uuid(), crates_requested: 2, grams_amount: 12000, requested_at: "2026-12-16T10:00:00Z", requested_by: null, products: { name: "Tomate Daniela" } },
      { id: uuid(), from_shop_id: 9, to_shop_id: 1, product_id: uuid(), crates_requested: 1, grams_amount: 1, requested_at: "2026-12-16T10:00:00Z", requested_by: null, products: null },
    ]);
    expect(mapPendingTransferRows(rows)).toEqual([expect.objectContaining({ id, from_shop_id: 3, to_shop_id: 1, product_name: "Tomate Daniela", grams_amount: 12000 })]);
  });

  it("says who asked for a transfer, but never the public demo's own signature", () => {
    const row = { id: uuid(), from_shop_id: 3, to_shop_id: 1, product_id: uuid(), crates_requested: 1, grams_amount: 6000, requested_at: "2026-12-16T10:00:00Z", products: { name: "Kiwi" } };
    const asked = (requested_by: string) => mapPendingTransferRows([PendingTransferRowSchema.parse({ ...row, requested_by })])[0].requested_by;
    expect(asked("Pilar")).toBe("Pilar");
    // The app signs a visitor's request, supabase/demo/setup.sql a simulated one.
    expect(asked(demoRequestedBy("Caja Shop 1"))).toBeNull();
    expect(asked("Demo · Caja 3")).toBeNull();
  });
});

describe("dashboard aggregation (§S7)", () => {
  it("recomputes combined average basket and margin from sums", () => {
    const rows = [
      { ...zeroSales("2026-12-16", 1), tickets: 10, revenue: 100.1, avg_basket: 10.01, gross_margin_eur: 30.03 },
      { ...zeroSales("2026-12-16", 2), tickets: 5, revenue: 49.95, avg_basket: 9.99, gross_margin_eur: 10 },
      zeroSales("2026-12-16", 3),
    ];
    expect(summarizeSales(rows)).toEqual({ tickets: 15, revenue: 150.05, avg_basket: 10, gross_margin_eur: 40.03, gross_margin_percent: 26.68 });
    expect(summarizeSales([zeroSales("2026-12-16", 1)])).toMatchObject({ avg_basket: 0, gross_margin_percent: null });
    expect(marginPercent({ revenue: 0, gross_margin_eur: 0 })).toBeNull();
  });

  it("builds 7 zero-filled Madrid days, newest first", () => {
    const days = buildDashboardDays("2026-12-16", [
      { ...zeroSales("2026-12-16", 2), tickets: 3, revenue: 20 },
      { ...zeroSales("2026-12-10", 1), tickets: 1, revenue: 5 },
      { ...zeroSales("2026-12-01", 1), tickets: 99, revenue: 999 }, // outside the window
    ]);
    expect(days.map((d) => d.day)).toEqual(["2026-12-16", "2026-12-15", "2026-12-14", "2026-12-13", "2026-12-12", "2026-12-11", "2026-12-10"]);
    expect(days[0].byShop[2].revenue).toBe(20);
    expect(days[0].byShop[1]).toEqual(zeroSales("2026-12-16", 1));
    expect(days[0].total).toMatchObject({ tickets: 3, revenue: 20 });
    expect(days[6].total.revenue).toBe(5);
  });
});
