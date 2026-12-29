import { z } from "zod";
import { CategoryBracketSchema, INVOICE_STATUSES, isShopId, IvaRateSchema, type ShopId } from "@/lib/contracts";
import type { PriceBookRow } from "@/lib/price-book";
import { DbId, DbInt, DbNum, firstIfArray } from "@/lib/supabase/values";
import { OPEN_PUBLISHED_WINDOW_DAYS, remainingCrates, sumCratesByShop } from "./drafts";
import type { DraftLineDto } from "./types";

/**
 * Zod schemas + mappers for the PostgREST rows read by queries.ts. Pure (no I/O) so
 * they are unit-tested; queries.ts only fetches (readRows) and delegates here.
 */

/** shops.id of an unloading event: the foreign key only allows shops 1..3. */
const DbShopId = DbInt.pipe(z.custom<ShopId>((n) => isShopId(n), "shop_id must be 1, 2 or 3"));

const ProductEmbed = z.object({
  name: z.string(),
  category_bracket: CategoryBracketSchema,
  image_url: z.string().nullable(),
  current_retail_price_per_kg: DbNum,
  is_active: z.boolean(),
  unit_price: DbNum.nullish(),
  units_per_case: DbInt.nullish(),
  offer_units: DbInt.nullish(),
  offer_price: DbNum.nullish(),
  min_units: DbInt.nullish(),
});

const SupplierEmbed = z.object({ name: z.string() });

const InvoiceEmbed = z.object({
  invoice_number: z.string().nullable(),
  invoice_date: z.string(),
  source: z.string(),
});

const EventRow = z.object({
  id: DbId,
  shop_id: DbShopId,
  confirmed_crates: DbInt,
  ai_detected_crates: DbInt.nullable(),
  created_at: z.string(),
  posted_to_ledger_at: z.string().nullable(),
});

export const DRAFT_LINES_SELECT =
  "id, invoice_id, product_id, raw_product_name, brand_name, crates_bought, crates_unloaded, total_weight_grams, weight_per_crate_grams, cost_per_kg, markup_percent, final_retail_price_per_kg, is_promo, proposed_image_url, needs_review, status, created_at, iva_percent, iva_printed, published_at, " +
  "sold_by, units_per_case, line_amount, cost_per_unit, final_unit_price, offer_said, offer_units, offer_price, " +
  "products(name, category_bracket, image_url, current_retail_price_per_kg, is_active, unit_price, units_per_case, offer_units, offer_price, min_units), suppliers(name), invoices(invoice_number, invoice_date, source), " +
  "unloading_events(id, shop_id, confirmed_crates, ai_detected_crates, created_at, posted_to_ledger_at)";

export const DraftRowSchema = z.object({
  id: DbId,
  invoice_id: DbId,
  product_id: DbId,
  raw_product_name: z.string(),
  brand_name: z.string().nullable(),
  crates_bought: DbInt,
  crates_unloaded: DbInt,
  /** null on a line sold by unit, which has the figures below instead. */
  total_weight_grams: DbInt.nullable(),
  weight_per_crate_grams: DbInt.nullable(),
  cost_per_kg: DbNum.nullable(),
  markup_percent: DbNum,
  final_retail_price_per_kg: DbNum.nullable(),
  sold_by: z.enum(["weight", "unit"]).optional(),
  units_per_case: DbInt.nullish(),
  line_amount: DbNum.nullish(),
  cost_per_unit: DbNum.nullish(),
  final_unit_price: DbNum.nullish(),
  offer_said: z.boolean().optional(),
  offer_units: DbInt.nullish(),
  offer_price: DbNum.nullish(),
  is_promo: z.boolean(),
  proposed_image_url: z.string().nullable(),
  needs_review: z.boolean(),
  status: z.enum(INVOICE_STATUSES),
  created_at: z.string(),
  iva_percent: DbInt.pipe(IvaRateSchema).nullable(),
  iva_printed: DbNum.nullable(),
  published_at: z.string().nullable(),
  products: z.preprocess(firstIfArray, ProductEmbed),
  suppliers: z.preprocess(firstIfArray, SupplierEmbed.nullable()).optional(),
  invoices: z.preprocess(firstIfArray, InvoiceEmbed.nullable()).optional(),
  unloading_events: z.array(EventRow).nullable().optional(),
});
export type DraftRow = z.infer<typeof DraftRowSchema>;

const offerOfRow = (units: number | null | undefined, price: number | null | undefined) => (units == null || price == null ? null : { units, price });

/** `book`: the product's row of price_book(), for what the line itself does not know. */
export function mapDraftRow(row: DraftRow, book?: PriceBookRow): DraftLineDto {
  const last = book?.last_purchase;
  const events = [...(row.unloading_events ?? [])]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((e) => ({
      id: e.id,
      shop_id: e.shop_id,
      confirmed_crates: e.confirmed_crates,
      ai_detected_crates: e.ai_detected_crates,
      created_at: e.created_at,
      posted: e.posted_to_ledger_at !== null,
    }));
  const byUnit = row.sold_by === "unit";
  const lastCost = byUnit ? last?.cost_per_unit : last?.cost_per_kg;
  const unit: DraftLineDto["unit"] = byUnit
    ? {
        units_per_case: row.units_per_case ?? null,
        line_amount: row.line_amount ?? null,
        cost_per_unit: row.cost_per_unit ?? null,
        product_units_per_case: row.products.units_per_case ?? null,
        offer_said: row.offer_said ?? false,
        offer: offerOfRow(row.offer_units, row.offer_price),
        product_offer: offerOfRow(row.products.offer_units, row.products.offer_price),
        min_units: row.products.min_units ?? null,
      }
    : undefined;
  return {
    ...(unit ? { unit } : {}),
    invoice_line_id: row.id,
    invoice_id: row.invoice_id,
    product_id: row.product_id,
    product_name: row.products.name,
    category_bracket: row.products.category_bracket,
    product_image_url: row.products.image_url,
    product_current_price_per_kg: byUnit ? (row.products.unit_price ?? 0) : row.products.current_retail_price_per_kg,
    product_is_active: row.products.is_active,
    product_is_promo: book?.is_promo ?? false,
    product_iva: book?.iva_percent ?? null,
    last_purchase: last && lastCost != null ? { cost_per_kg: lastCost, supplier_name: last.supplier_name, invoice_date: last.invoice_date } : null,
    iva_percent: row.iva_percent,
    iva_printed: row.iva_printed,
    published_at: row.published_at,
    supplier_name: row.suppliers?.name ?? null,
    invoice_number: row.invoices?.invoice_number ?? null,
    invoice_date: row.invoices?.invoice_date ?? row.created_at.slice(0, 10),
    invoice_source: row.invoices?.source ?? "ai",
    raw_product_name: row.raw_product_name,
    brand_name: row.brand_name,
    crates_bought: row.crates_bought,
    crates_unloaded: row.crates_unloaded,
    total_weight_grams: row.total_weight_grams ?? 0,
    weight_per_crate_grams: row.weight_per_crate_grams ?? 0,
    cost_per_kg: (byUnit ? row.cost_per_unit : row.cost_per_kg) ?? 0,
    markup_percent: row.markup_percent,
    final_retail_price_per_kg: (byUnit ? row.final_unit_price : row.final_retail_price_per_kg) ?? 0,
    is_promo: row.is_promo,
    proposed_image_url: row.proposed_image_url,
    needs_review: row.needs_review,
    status: row.status,
    created_at: row.created_at,
    events,
    crates_by_shop: sumCratesByShop(events),
  };
}

/** Lower bound (ISO) of `published_at` for the published lines the workspace still offers for unloading. */
export function openPublishedSince(now: Date): string {
  return new Date(now.getTime() - OPEN_PUBLISHED_WINDOW_DAYS * 86_400_000).toISOString();
}

/**
 * Published lines that still have crates on the van. PostgREST cannot compare two
 * columns (crates_unloaded < crates_bought), so queries.ts reads a recency-bounded
 * page of published lines and this filters it.
 */
export function openPublishedLines(lines: readonly DraftLineDto[]): DraftLineDto[] {
  return lines.filter((l) => l.status === "published" && remainingCrates(l) > 0);
}
