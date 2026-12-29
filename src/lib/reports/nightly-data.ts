import "server-only";
import { ClosingOverviewSchema } from "@/lib/closing/types";
import { z } from "zod";
import type { FeatureOverride } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { loadPartDays, loadStockCurrency, tillOffShops } from "@/lib/shop-facts";
import { stockKnownAtEnd, withGapDays } from "@/lib/stock-currency";
import type { Shop } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import { callRpc, callRpcAllRows } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { ProductDaysSchema, salesKnown, ShopDaysSchema, type ProductDay, type ShopDay } from "@/lib/shop-day";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { PriceMismatchRowsSchema, type PriceMismatchRow } from "./price-mismatch";

/**
 * Loads the nightly report inputs for one Madrid day: shop_day_sales and product_day_sales,
 * which know tickets and scales alike and are what Resumen and Cierre read, daily_spoilage and
 * the packaged goods thrown away, daily_price_mismatches, the 3 shops, the stock of the products
 * sold, and what is not known (days without sales by product, stock_currency).
 * Every row set is Zod-parsed; a failed read or an unexpected shape throws DbError (an
 * RPC error code throws AppError), and the cron runner records it in cron_runs.
 *
 * The per-product row sets are read in pages: with hundreds of products they pass
 * PostgREST's max_rows, which drops rows without an error. (The sales come as one value.)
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

/** View columns are nullable; rows without a shop or product are skipped. */
const InventoryRowsSchema = z.array(
  z.object({
    shop_id: DbInt.nullable(),
    product_id: DbId.nullable(),
    remaining_grams: DbInt.nullable(),
    default_crate_weight_grams: DbInt.nullable(),
  }),
);

const NamesSchema = z.array(z.object({ id: DbId, name: z.string() }));

/** daily_costed_sales(): the takings and unrounded margin of the lines with a known cost. */
export const CostedRowsSchema = z.array(z.object({ shop_id: DbInt, cost_known_revenue: DbNum, margin: DbNum, lines_without_cost: DbInt }));

/** daily_spoilage(day): merma written off per shop × product, grams > 0. */
const SpoilageRowsSchema = z.array(z.object({ shop_id: DbInt, product_id: DbId, product_name: z.string(), grams: DbInt }));

export interface NightlySalesRow {
  product_id: string;
  product_name: string;
  category_bracket: string;
  shop_id: number;
  grams_sold: number;
  /** A product sold by unit, whose grams are 0. */
  units_sold?: number;
  revenue: number;
  /** A sum over no costed line adds nothing: 0. */
  cost_eur: number;
  gross_margin_eur: number;
  lines_without_cost: number;
  /** The takings of the lines WITH a cost: the margin-percent denominator. */
  cost_known_revenue: number;
}

/** What a shop's tickets come to (daily_shop_sales): Cierre checks them against what was paid. */
export interface NightlyDailyRow {
  shop_id: number;
  tickets: number;
  line_items: number;
  revenue: number;
  avg_basket: number;
  gross_margin_eur: number;
}

export type CostedRow = z.output<typeof CostedRowsSchema>[number];
/** `units`: a product thrown away by unit, whose grams are 0. */
export type NightlySpoilageRow = z.output<typeof SpoilageRowsSchema>[number] & { units?: number };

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
  /**
   * shop_day_sales(): each shop's money, tickets and margin, tickets and scale together. Where a shop has its row, that row is
   * what is said of it, and `daily` and `costed` are not read.
   */
  days?: readonly ShopDay[];
  daily: readonly NightlyDailyRow[];
  /** The base of margin %. A shop missing here (hand-built inputs) takes it from the rounded rows. */
  costed?: readonly CostedRow[];
  spoilage: readonly NightlySpoilageRow[];
  /** Shops whose sales by product are not known: no sales recorded, or only a scale's total. */
  unknownShops?: readonly number[];
  /** Those of them that sell without a till: it is why nobody knows. */
  noTillShops?: readonly number[];
  /** Shops whose till was off for part of the day: their sales are not complete. */
  partDayShops?: readonly number[];
  /** Shop × product pairs whose stock is not known at the end of the day (rule R2). */
  unknownStock?: ReadonlyArray<{ shop_id: number; product_id: string }>;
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

/** What the message cannot say of the day: which sales and which stock are not known. */
async function loadUnknowns(
  client: ServiceClient,
  date: string,
  shops: readonly Shop[],
  days: readonly ShopDay[],
  productIds: readonly string[],
  switches: readonly FeatureOverride[],
): Promise<Pick<NightlyInputs, "unknownShops" | "noTillShops" | "partDayShops" | "unknownStock">> {
  const [currency, partDays] = await Promise.all([loadStockCurrency(client, date), loadPartDays(client, switches)]);
  const tillOff = new Set(tillOffShops(switches));

  const since = new Map(currency.since.map((r) => [`${r.shop_id}:${r.product_id}`, r.day]));
  // A till switched halfway through the day: the scale sold part of it without a record.
  const partDay = new Set(partDays.filter((p) => p.day === date).map((p) => p.shop_id));
  const gapsOf = (shopId: number) => {
    const s = currency.shops.find((x) => x.shop_id === shopId);
    const gaps = s && { gapBefore: s.gap_before, gapOnDay: s.gap_on_day, restarted: s.restarted ?? false, restartDay: s.restart_day ?? null };
    return withGapDays(gaps, partDays.filter((p) => p.shop_id === shopId).map((p) => p.day), date);
  };
  const unknownStock = shops.flatMap((shop) => {
    const gaps = gapsOf(shop.id);
    // With its till on all day, the day still running never counts against a shop.
    const running = !tillOff.has(shop.id) && !(partDay.has(shop.id) && !((gaps.restartDay ?? "") >= date));
    return productIds
      .filter((id) => !stockKnownAtEnd(since.get(`${shop.id}:${id}`), gaps, date, running))
      .map((product_id) => ({ shop_id: shop.id, product_id }));
  });

  return {
    unknownShops: days.filter((d) => !salesKnown(d.state)).map((d) => d.shop_id),
    noTillShops: shops.map((s) => s.id).filter((id) => tillOff.has(id) || partDay.has(id)),
    partDayShops: [...partDay],
    unknownStock,
  };
}

/**
 * `priceMismatches: false` (the switch "Aviso de precios distintos" is off) leaves that section
 * out. `overrides`: the feature switches in force, when the caller has them. `days`: shop_day_sales() of the day, when the
 * caller tells of it too: both then say the same of a shop, also while a sale comes in.
 */
export async function loadNightlyInputs(
  client: ServiceClient,
  date: string,
  options: { priceMismatches?: boolean; overrides?: readonly FeatureOverride[]; days?: readonly ShopDay[] } = {},
): Promise<NightlyInputs> {
  const switches = options.overrides ?? (await loadFeatureOverrides(client));
  const [products, days, spoilage, thrownByUnit, priceMismatches, shops] = await Promise.all([
    callRpc(client, "product_day_sales", { p_day: date }, ProductDaysSchema),
    options.days ?? callRpc(client, "shop_day_sales", { p_from: date, p_to: date }, ShopDaysSchema),
    callRpcAllRows(client, "daily_spoilage", { p_day: date }, SpoilageRowsSchema, (r) => `${r.shop_id}:${r.product_id}`),
    // daily_spoilage is of weighed goods; what was thrown away by unit stands in the shops' entries. Whatever is switched off
    // since: it was thrown away.
    loadUnitWaste(client, date),
    options.priceMismatches === false
      ? Promise.resolve([])
      : callRpcAllRows(client, "daily_price_mismatches", { p_day: date }, PriceMismatchRowsSchema, (r) =>
          [r.shop_id, r.product_id, r.sold_price_per_kg, r.list_price_per_kg].join(":"),
        ),
    loadShops(client),
  ]);

  // Beside a scale's total without its products, what the tickets have is not what the shop sold: it is in no product.
  const detailed = new Set(days.filter((d) => salesKnown(d.state)).map((d) => d.shop_id));
  const sales = products.filter((p) => detailed.has(p.shop_id)).map(salesRow);

  // The report shows unsold stock only for the weighed products sold today.
  const soldIds = [...new Set(sales.filter((r) => r.units_sold === undefined).map((r) => r.product_id))].sort();
  const [inventory, unknowns] = await Promise.all([
    soldIds.length === 0 ? [] : loadSoldInventory(client, soldIds),
    loadUnknowns(client, date, shops, days, soldIds, switches),
  ]);

  return { date, shops, sales, inventory, days, daily: [], spoilage: [...spoilage.filter((r) => r.grams > 0), ...thrownByUnit], priceMismatches, ...unknowns };
}

async function loadUnitWaste(client: ServiceClient, date: string): Promise<NightlySpoilageRow[]> {
  const { shops } = await callRpc(client, "closing_overview", { p_day: date }, ClosingOverviewSchema);
  const entries = shops.flatMap((s) => s.waste.flatMap((w) => (w.units !== null && w.voided_at === null ? [{ shop_id: s.shop_id, product_id: w.product_id, units: w.units }] : [])));
  if (entries.length === 0) return [];
  const names = readRows("products.names", NamesSchema, await client.from("products").select("id, name").in("id", [...new Set(entries.map((e) => e.product_id))]));
  return entries.map((e) => ({ ...e, product_name: names.find((n) => n.id === e.product_id)?.name ?? "", grams: 0 }));
}

/** Goods by unit have their units and no grams. */
function salesRow(r: ProductDay): NightlySalesRow {
  return {
    product_id: r.product_id,
    product_name: r.product_name,
    category_bracket: r.category_bracket,
    shop_id: r.shop_id,
    grams_sold: r.grams_sold ?? 0,
    ...(r.sold_by === "unit" && { units_sold: r.units_sold ?? 0 }),
    revenue: r.revenue,
    cost_eur: r.cost_eur ?? 0,
    gross_margin_eur: r.gross_margin_eur ?? 0,
    lines_without_cost: r.lines_without_cost,
    cost_known_revenue: r.cost_known_revenue ?? 0,
  };
}
