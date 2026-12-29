import type { CategoryBracket, InvoiceStatus, IvaRate, ShopId } from "@/lib/contracts";
import type { PriceBookRow } from "@/lib/price-book";
import type { LastPurchase } from "./last-purchase";
import type { Offer } from "@/lib/money";
import type { Shop } from "@/lib/shops";

/**
 * Serializable DTOs passed from the unloading page (queries.ts) to its client components.
 * The dashboard's are in dashboard.ts. Plain JSON only: no Dates, no Maps, no class instances.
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

/** What only a line of goods by the case has. */
export interface UnitLineDto {
  /** The line's case, else the one typed for it; null = nobody has said. Never guessed. */
  units_per_case: number | null;
  /** What the whole line cost, as printed. */
  line_amount: number | null;
  /** € per unit as printed; null until the case size is known. */
  cost_per_unit: number | null;
  /** The case the product came in last time; null = never. */
  product_units_per_case: number | null;
  /** The owner has said something of the offer with these goods: `offer`, null = none. */
  offer_said: boolean;
  offer: Offer | null;
  /** The offer the shops have today. */
  product_offer: Offer | null;
  min_units: number | null;
}

/**
 * For goods sold by unit (`unit` present) the three "per_kg" figures are per unit: cost_per_kg, product_current_price_per_kg
 * and final_retail_price_per_kg; the grams are 0.
 */
export interface DraftLineDto {
  unit?: UnitLineDto;
  invoice_line_id: string;
  invoice_id: string;
  product_id: string;
  product_name: string;
  category_bracket: CategoryBracket;
  /** products.image_url (current POS image). */
  product_image_url: string | null;
  /** Price the POS shows today (used to count real price changes). */
  product_current_price_per_kg: number;
  /** The OFERTA mark the shops show today. */
  product_is_promo: boolean;
  /** The product's own rate today; null = nobody has said it. */
  product_iva: IvaRate | null;
  /** The newest published purchase; null = never bought before. */
  last_purchase: LastPurchase | null;
  /** The line's rate; null = asked and not said. */
  iva_percent: IvaRate | null;
  /** What the paper says, whatever it is; null = nothing printed. */
  iva_printed: number | null;
  /** When it was published (published lines only). */
  published_at: string | null;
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

export type LeftoverReason = "not_arrived" | "entry_error" | "cleared";

export interface ClearedLine {
  invoice_line_id: string;
  product_name: string;
  crates: number;
  reason: LeftoverReason;
  closed_at: string;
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
  /** Every product with its price, rate and last purchase (rpc price_book). */
  products: PriceBookRow[];
  /** Leftover crates taken off in the last days: they can still come back. */
  cleared: ClearedLine[];
  /** false while no crate of any scanned invoice was ever unloaded: the old leftovers are then only counted. */
  cratesEverScanned: boolean;
}
