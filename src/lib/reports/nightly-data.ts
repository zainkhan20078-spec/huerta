import "server-only";
import { z } from "zod";
import type { Shop } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import { callRpc, callRpcAllRows } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { PriceMismatchRowsSchema, type PriceMismatchRow } from "./price-mismatch";

/**
 * Loads the nightly report inputs for one Madrid day: report_sales_by_product_shop,
 * daily_shop_sales, daily_costed_sales, daily_spoilage, daily_price_mismatches, the 3 shops and
 * the stock of the products sold.
 * Every row set is Zod-parsed; a failed read or an unexpected shape throws DbError (an
 * RPC error code throws AppError), and the cron runner records it in cron_runs.
 *
 * The per-product row sets are read in pages: with hundreds of products they pass
 * PostgREST's max_rows, which drops rows without an error.
 *
 * Stock is read from v_shop_live_inventory ONLY for the products sold that day, in
 * chunks of INVENTORY_ID_CHUNK ids, each paginated with an exact count: PostgREST
 * silently truncates any response at max_rows (1000), so an unbounded read of the
 * whole view (active shops × every product with history) would drop arbitrary rows.
 */

/** ids per `in.(…)` filter: keeps the request URL around 4 KB. */
export const INVENTORY_ID_CHUNK = 100;
/** Rows per page; equal to PostgREST max_rows (supabase/config.toml). A smaller server cap is handled by the count. */
export const INVENTORY_PAGE_ROWS = 1000;

/** A money sum over no costed line comes back null from SQL: it adds nothing. */
const DbSum = DbNum.nullable().transform((v) => v ?? 0);

const SalesRowsSchema = z.array(
  z.object({
    product_id: DbId,
    product_name: z.string(),
    category_bracket: z.string(),
    shop_id: DbInt,
    grams_sold: DbInt,
    revenue: DbNum,
    cost_eur: DbSum,
    gross_margin_eur: DbSum,
    lines_without_cost: DbInt,
    /** round(sum(line_total) of the lines WITH a cost snapshot, 2): the margin-percent denominator. */
    cost_known_revenue: DbSum,
  }),
);

/** View columns are nullable; rows without a shop or product are skipped. */
const InventoryRowsSchema = z.array(
  z.object({
    shop_id: DbInt.nullable(),
    product_id: DbId.nullable(),
    remaining_grams: DbInt.nullable(),
    default_crate_weight_grams: DbInt.nullable(),
  }),
);

const DailyRowsSchema = z.array(
  z.object({
    shop_id: DbInt,
    tickets: DbInt,
    line_items: DbInt,
    revenue: DbNum,
    avg_basket: DbSum,
    gross_margin_eur: DbSum,
  }),
);

/** daily_costed_sales(): the takings and unrounded margin of the lines with a known cost. */
export const CostedRowsSchema = z.array(z.object({ shop_id: DbInt, cost_known_revenue: DbNum, margin: DbNum, lines_without_cost: DbInt }));

/** daily_spoilage(day): merma written off per shop × product, grams > 0. */
const SpoilageRowsSchema = z.array(z.object({ shop_id: DbInt, product_id: DbId, product_name: z.string(), grams: DbInt }));

export type NightlySalesRow = z.output<typeof SalesRowsSchema>[number];
export type NightlyDailyRow = z.output<typeof DailyRowsSchema>[number];
export type CostedRow = z.output<typeof CostedRowsSchema>[number];
export type NightlySpoilageRow = z.output<typeof SpoilageRowsSchema>[number];

export interface NightlyInventoryRow {
  shop_id: number;
  product_id: string;
  remaining_grams: number;
  default_crate_weight_grams: number | null;
}

export interface NightlyInputs {
  date: string;
  shops: readonly Shop[];
  sales: readonly NightlySalesRow[];
  inventory: readonly NightlyInventoryRow[];
  daily: readonly NightlyDailyRow[];
  /** The base of margin %. A shop missing here (hand-built inputs) takes it from the rounded rows. */
  costed?: readonly CostedRow[];
  spoilage: readonly NightlySpoilageRow[];
  priceMismatches: readonly PriceMismatchRow[];
}

/** Every v_shop_live_inventory row of `productIds` (one chunk), page by page. */
async function loadInventoryChunk(client: ServiceClient, productIds: readonly string[]): Promise<NightlyInventoryRow[]> {
  const rows: NightlyInventoryRow[] = [];
  let from = 0;
  for (;;) {
    const res = await client
      .from("v_shop_live_inventory")
      .select("shop_id, product_id, remaining_grams, default_crate_weight_grams", { count: "exact" })
      .in("product_id", [...productIds])
      .order("product_id")
      .order("shop_id")
      .range(from, from + INVENTORY_PAGE_ROWS - 1);
    const page = readRows("v_shop_live_inventory", InventoryRowsSchema, res);
    for (const r of page) {
      if (r.shop_id === null || r.product_id === null) continue;
      rows.push({ shop_id: r.shop_id, product_id: r.product_id, remaining_grams: r.remaining_grams ?? 0, default_crate_weight_grams: r.default_crate_weight_grams });
    }
    from += page.length;
    // Done when the exact count is reached; without a count, when a page comes back empty.
    if (page.length === 0 || (typeof res.count === "number" && from >= res.count)) return rows;
  }
}

async function loadSoldInventory(client: ServiceClient, productIds: readonly string[]): Promise<NightlyInventoryRow[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < productIds.length; i += INVENTORY_ID_CHUNK) chunks.push(productIds.slice(i, i + INVENTORY_ID_CHUNK));
  const pages = await Promise.all(chunks.map((ids) => loadInventoryChunk(client, ids)));
  return pages.flat();
}

/** `priceMismatches: false` (the switch "Aviso de precios distintos" is off) leaves that section out. */
export async function loadNightlyInputs(client: ServiceClient, date: string, options: { priceMismatches?: boolean } = {}): Promise<NightlyInputs> {
  const [sales, daily, costed, spoilage, priceMismatches, shops] = await Promise.all([
    callRpcAllRows(client, "report_sales_by_product_shop", { p_day: date }, SalesRowsSchema, (r) => `${r.product_id}:${r.shop_id}`),
    callRpc(client, "daily_shop_sales", { p_from: date, p_to: date }, DailyRowsSchema),
    callRpc(client, "daily_costed_sales", { p_from: date, p_to: date }, CostedRowsSchema),
    callRpcAllRows(client, "daily_spoilage", { p_day: date }, SpoilageRowsSchema, (r) => `${r.shop_id}:${r.product_id}`),
    options.priceMismatches === false
      ? Promise.resolve([])
      : callRpcAllRows(client, "daily_price_mismatches", { p_day: date }, PriceMismatchRowsSchema, (r) =>
          [r.shop_id, r.product_id, r.sold_price_per_kg, r.list_price_per_kg].join(":"),
        ),
    loadShops(client),
  ]);

  // The report shows unsold stock only for the products sold today.
  const soldIds = [...new Set(sales.map((r) => r.product_id))].sort();
  const inventory = soldIds.length === 0 ? [] : await loadSoldInventory(client, soldIds);

  return { date, shops, sales, inventory, daily, costed, spoilage: spoilage.filter((r) => r.grams > 0), priceMismatches };
}
