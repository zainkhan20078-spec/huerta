import type { CategoryBracket, InvoiceStatus, ShopId } from "@/lib/contracts";
import type { Shop } from "@/lib/shops";

/**
 * Serializable DTOs passed from the admin server components (queries.ts) to the
 * client components. Plain JSON only: no Dates, no Maps, no class instances.
 */

export type CratesByShop = Record<ShopId, number>;

export interface UnloadingEventDto {
  id: string;
  shop_id: ShopId;
  confirmed_crates: number;
  ai_detected_crates: number | null;
  created_at: string;
  /** true once the event has been written to inventory_ledger (cannot be undone). */
  posted: boolean;
}

export interface DraftLineDto {
  invoice_line_id: string;
  invoice_id: string;
  product_id: string;
  product_name: string;
  category_bracket: CategoryBracket;
  /** products.image_url (current POS image). */
  product_image_url: string | null;
  /** Price the POS shows today (used to count real price changes). */
  product_current_price_per_kg: number;
  /** false for products created by the AI/manual flow that were never published. */
  product_is_active: boolean;
  supplier_name: string | null;
  invoice_number: string | null;
  invoice_date: string;
  invoice_source: string;
  raw_product_name: string;
  brand_name: string | null;
  crates_bought: number;
  crates_unloaded: number;
  total_weight_grams: number;
  weight_per_crate_grams: number;
  cost_per_kg: number;
  markup_percent: number;
  final_retail_price_per_kg: number;
  is_promo: boolean;
  /** Cropped crate photo proposed as the POS button image. */
  proposed_image_url: string | null;
  needs_review: boolean;
  /** "published" only for the lines in DraftWorkspaceDto.openPublished. */
  status: InvoiceStatus;
  created_at: string;
  /** Oldest first. */
  events: UnloadingEventDto[];
  /** Σ confirmed_crates per shop. */
  crates_by_shop: CratesByShop;
}

export interface DraftWorkspaceDto {
  /** Draft lines: the price cards, and everything "Publicar en las 3 tiendas" sends. */
  drafts: DraftLineDto[];
  /**
   * Recently published lines that still have crates on the van. They can still be
   * unloaded (crate scan + AssignShopModal; record_unloading_event posts them to the
   * ledger at once) but are NOT price cards and never part of the publish summary.
   */
  openPublished: DraftLineDto[];
  shops: Shop[];
}

export interface DailyShopSalesDto {
  day: string;
  shop_id: ShopId;
  tickets: number;
  revenue: number;
  avg_basket: number;
  gross_margin_eur: number;
}

export interface SalesTotalsDto {
  tickets: number;
  revenue: number;
  avg_basket: number;
  gross_margin_eur: number;
  /** gross margin / revenue × 100, null without revenue. */
  gross_margin_percent: number | null;
}

export interface DashboardDayDto {
  day: string;
  byShop: Record<ShopId, DailyShopSalesDto>;
  total: SalesTotalsDto;
}

export interface PendingTransferDto {
  id: string;
  from_shop_id: ShopId;
  to_shop_id: ShopId;
  product_id: string;
  product_name: string;
  crates_requested: number;
  grams_amount: number;
  requested_at: string;
  requested_by: string | null;
}

/** Today's lines of one shop × product charged at another price than the list price. */
export interface PriceMismatchDto {
  shop_id: number;
  product_id: string;
  product_name: string;
  sold_price_per_kg: number;
  list_price_per_kg: number;
  lines: number;
}

export interface DashboardDto {
  today: string;
  shops: Shop[];
  /** Newest first, exactly 7 entries (today … today − 6), zero-filled. */
  days: DashboardDayDto[];
  priceMismatches: PriceMismatchDto[];
  pendingTransfers: PendingTransferDto[];
  draftCount: number;
}
