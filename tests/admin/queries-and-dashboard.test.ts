import { describe, expect, it } from "vitest";
import { z } from "zod";
import { OPEN_PUBLISHED_WINDOW_DAYS } from "@/lib/admin/drafts";
import { mapTransferRows, TransferRowSchema } from "@/lib/admin/dashboard-data";
import { DraftRowSchema, mapDraftRow, openPublishedLines, openPublishedSince } from "@/lib/admin/query-parsers";
import { ShopDaySchema } from "@/lib/shop-day";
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
    iva_percent: 4,
    iva_printed: null,
    published_at: null,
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

describe("shop-day and transfer rows", () => {
  it("reads a day nobody recorded as unknown, never as 0, and rejects a figure that is no number", () => {
    const row = {
      shop_id: 3, day: "2026-12-16", state: "missing", opening: "open", today: false, first_record: null, part_day: false, sells_on: "scale",
      revenue: null, tickets: null, booking_id: null, covers_from: null, covers_to: null, scale_unused: false, lines: 0,
      gross_margin_eur: null, margin: null, cost_known_revenue: null, lines_without_cost: 0,
    };
    expect(ShopDaySchema.parse(row)).toMatchObject({ revenue: null, tickets: null, gross_margin_eur: null });
    expect(ShopDaySchema.safeParse({ ...row, revenue: "" }).success).toBe(false);
    expect(ShopDaySchema.safeParse({ ...row, tickets: 1.5 }).success).toBe(false);
  });

  it("maps transfers with product names and what was decided", () => {
    const id = uuid();
    const rows = z.array(TransferRowSchema).parse([
      { id, from_shop_id: 3, to_shop_id: 1, product_id: uuid(), crates_requested: 2, grams_amount: 12000, status: "approved", requested_at: "2026-12-16T10:00:00Z", requested_by: null, products: { name: "Tomate Daniela" } },
      { id: uuid(), from_shop_id: 9, to_shop_id: 1, product_id: uuid(), crates_requested: 1, grams_amount: 1, status: "pending", requested_at: "2026-12-16T10:00:00Z", requested_by: null, products: null },
    ]);
    expect(mapTransferRows(rows)).toEqual([expect.objectContaining({ id, from_shop_id: 3, to_shop_id: 1, product_name: "Tomate Daniela", grams_amount: 12000, status: "approved" })]);
  });
});
