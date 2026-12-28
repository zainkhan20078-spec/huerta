import { z } from "zod";
import { CategoryBracketSchema, INVOICE_STATUSES, isShopId, type ShopId } from "@/lib/contracts";
import { isDemoRequester } from "@/lib/public-demo/config";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { OPEN_PUBLISHED_WINDOW_DAYS, remainingCrates, sumCratesByShop } from "./drafts";
import type { DailyShopSalesDto, DraftLineDto, PendingTransferDto } from "./types";

/**
 * Zod schemas + mappers for the PostgREST rows read by queries.ts. Pure (no I/O) so
 * they are unit-tested; queries.ts only fetches (readRows) and delegates here.
 */

/** shops.id of an unloading event: the foreign key only allows shops 1..3. */
const DbShopId = DbInt.pipe(z.custom<ShopId>((n) => isShopId(n), "shop_id must be 1, 2 or 3"));

/** Many-to-one embeds arrive as an object; tolerate a one-element array too. */
function firstIfArray(v: unknown): unknown {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

const ProductEmbed = z.object({
  name: z.string(),
  category_bracket: CategoryBracketSchema,
  image_url: z.string().nullable(),
  current_retail_price_per_kg: DbNum,
  is_active: z.boolean(),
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
  "id, invoice_id, product_id, raw_product_name, brand_name, crates_bought, crates_unloaded, total_weight_grams, weight_per_crate_grams, cost_per_kg, markup_percent, final_retail_price_per_kg, is_promo, proposed_image_url, needs_review, status, created_at, " +
  "products(name, category_bracket, image_url, current_retail_price_per_kg, is_active), suppliers(name), invoices(invoice_number, invoice_date, source), " +
  "unloading_events(id, shop_id, confirmed_crates, ai_detected_crates, created_at, posted_to_ledger_at)";

export const DraftRowSchema = z.object({
  id: DbId,
  invoice_id: DbId,
  product_id: DbId,
  raw_product_name: z.string(),
  brand_name: z.string().nullable(),
  crates_bought: DbInt,
  crates_unloaded: DbInt,
  total_weight_grams: DbInt,
  weight_per_crate_grams: DbInt,
  cost_per_kg: DbNum,
  markup_percent: DbNum,
  final_retail_price_per_kg: DbNum,
  is_promo: z.boolean(),
  proposed_image_url: z.string().nullable(),
  needs_review: z.boolean(),
  status: z.enum(INVOICE_STATUSES),
  created_at: z.string(),
  products: z.preprocess(firstIfArray, ProductEmbed),
  suppliers: z.preprocess(firstIfArray, SupplierEmbed.nullable()).optional(),
  invoices: z.preprocess(firstIfArray, InvoiceEmbed.nullable()).optional(),
  unloading_events: z.array(EventRow).nullable().optional(),
});
export type DraftRow = z.infer<typeof DraftRowSchema>;

export function mapDraftRow(row: DraftRow): DraftLineDto {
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
  return {
    invoice_line_id: row.id,
    invoice_id: row.invoice_id,
    product_id: row.product_id,
    product_name: row.products.name,
    category_bracket: row.products.category_bracket,
    product_image_url: row.products.image_url,
    product_current_price_per_kg: row.products.current_retail_price_per_kg,
    product_is_active: row.products.is_active,
    supplier_name: row.suppliers?.name ?? null,
    invoice_number: row.invoices?.invoice_number ?? null,
    invoice_date: row.invoices?.invoice_date ?? row.created_at.slice(0, 10),
    invoice_source: row.invoices?.source ?? "ai",
    raw_product_name: row.raw_product_name,
    brand_name: row.brand_name,
    crates_bought: row.crates_bought,
    crates_unloaded: row.crates_unloaded,
    total_weight_grams: row.total_weight_grams,
    weight_per_crate_grams: row.weight_per_crate_grams,
    cost_per_kg: row.cost_per_kg,
    markup_percent: row.markup_percent,
    final_retail_price_per_kg: row.final_retail_price_per_kg,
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

/** Rows of daily_shop_sales() (§S7). */
export const DailySalesRowSchema = z.object({
  day: z.string(),
  shop_id: DbInt,
  tickets: DbInt,
  revenue: DbNum,
  avg_basket: DbNum,
  /** null when none of the day's lines had a cost snapshot (product never costed). */
  gross_margin_eur: DbNum.nullable(),
});

/**
 * Rows of daily_shop_sales(); shops outside 1..3 are ignored. The margin is summed over
 * the lines that have a cost, like the partial sums: a day without any costed line has 0 €.
 */
export function mapDailySalesRows(rows: ReadonlyArray<z.infer<typeof DailySalesRowSchema>>): DailyShopSalesDto[] {
  const out: DailyShopSalesDto[] = [];
  for (const r of rows) {
    if (!isShopId(r.shop_id)) continue;
    out.push({
      day: r.day.slice(0, 10),
      shop_id: r.shop_id,
      tickets: r.tickets,
      revenue: r.revenue,
      avg_basket: r.avg_basket,
      gross_margin_eur: r.gross_margin_eur ?? 0,
    });
  }
  return out;
}

export const PENDING_TRANSFERS_SELECT = "id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, requested_at, requested_by, products(name)";

export const PendingTransferRowSchema = z.object({
  id: DbId,
  from_shop_id: DbInt,
  to_shop_id: DbInt,
  product_id: DbId,
  crates_requested: DbInt,
  grams_amount: DbInt,
  requested_at: z.string(),
  requested_by: z.string().nullable(),
  products: z.preprocess(firstIfArray, z.object({ name: z.string() }).nullable()).optional(),
});

/** Pending transfer requests; rows naming a shop outside 1..3 are ignored. */
export function mapPendingTransferRows(rows: ReadonlyArray<z.infer<typeof PendingTransferRowSchema>>): PendingTransferDto[] {
  const out: PendingTransferDto[] = [];
  for (const r of rows) {
    const from = r.from_shop_id;
    const to = r.to_shop_id;
    if (!isShopId(from) || !isShopId(to)) continue;
    out.push({
      id: r.id,
      from_shop_id: from,
      to_shop_id: to,
      product_id: r.product_id,
      product_name: r.products?.name ?? "Producto",
      crates_requested: r.crates_requested,
      grams_amount: r.grams_amount,
      requested_at: r.requested_at,
      requested_by: isDemoRequester(r.requested_by) ? null : r.requested_by,
    });
  }
  return out;
}
