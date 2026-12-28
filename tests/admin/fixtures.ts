import { randomUUID } from "node:crypto";
import type { AnalyzeCratePhotoResponse } from "@/lib/contracts";
import { sumCratesByShop } from "@/lib/admin/drafts";
import type { DraftLineDto, UnloadingEventDto } from "@/lib/admin/types";

export const uuid = (): string => randomUUID();

export function makeEvent(overrides: Partial<UnloadingEventDto> = {}): UnloadingEventDto {
  return {
    id: uuid(),
    shop_id: 1,
    confirmed_crates: 1,
    ai_detected_crates: null,
    created_at: "2026-12-16T07:00:00.000Z",
    posted: false,
    ...overrides,
  };
}

/** Draft line with sensible defaults; crates_by_shop / crates_unloaded follow `events`. */
export function makeDraft(overrides: Partial<DraftLineDto> = {}): DraftLineDto {
  const events = overrides.events ?? [];
  const byShop = sumCratesByShop(events);
  const unloaded = events.reduce((acc, e) => acc + e.confirmed_crates, 0);
  return {
    invoice_line_id: uuid(),
    invoice_id: uuid(),
    product_id: uuid(),
    product_name: "Tomate Daniela",
    category_bracket: "Hortaliza",
    product_image_url: null,
    product_current_price_per_kg: 2.5,
    product_is_active: true,
    product_is_promo: false,
    product_iva: 4,
    last_purchase: null,
    iva_percent: 4,
    iva_printed: null,
    published_at: null,
    supplier_name: "Frutas Ebro SL",
    invoice_number: "A-100",
    invoice_date: "2026-12-16",
    invoice_source: "ai",
    raw_product_name: "TOMATE DANIELA",
    brand_name: "Huerta Sol",
    crates_bought: 10,
    crates_unloaded: unloaded,
    total_weight_grams: 60_000,
    weight_per_crate_grams: 6_000,
    cost_per_kg: 2,
    markup_percent: 35,
    final_retail_price_per_kg: 2.82,
    is_promo: false,
    proposed_image_url: null,
    needs_review: false,
    status: "draft",
    created_at: "2026-12-16T06:00:00.000Z",
    events,
    crates_by_shop: byShop,
    ...overrides,
    ...(overrides.events && overrides.crates_by_shop === undefined ? { crates_by_shop: byShop } : {}),
    ...(overrides.events && overrides.crates_unloaded === undefined ? { crates_unloaded: unloaded } : {}),
  };
}

export function makeAnalysis(overrides: Partial<AnalyzeCratePhotoResponse> = {}): AnalyzeCratePhotoResponse {
  return {
    matched_invoice_line_id: null,
    confidence_score: 0.9,
    detected_crate_count: 15,
    detected_crate_brand: "Huerta Sol",
    detected_produce: "tomate",
    remaining_unallocated_crates: null,
    needs_shop_selection: true,
    photo_url: "unloading-photos/2026-12-16/abc.jpg",
    product_image_url: null,
    candidates: [],
    ...overrides,
  };
}
