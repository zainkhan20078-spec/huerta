import "server-only";
import { ClosingOverviewSchema } from "@/lib/closing/types";
import { isOn } from "@/lib/features/resolve";
import { z } from "zod";
import { closesWeekly } from "@/lib/closing-days";
import { loadClosingDays, loadNotOpened } from "@/lib/closing-days-data";
import type { FeatureOverride } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { loadPartDays, loadStockCurrency, tillOffShops } from "@/lib/shop-facts";
import { stockKnownAtEnd, withGapDays } from "@/lib/stock-currency";
import type { Shop } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import { callRpc, callRpcAllRows } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { sumEur } from "@/lib/money";
import { ProductDaysSchema } from "@/lib/shop-day";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { PriceMismatchRowsSchema, type PriceMismatchRow } from "./price-mismatch";

/**
 * Loads the nightly report inputs for one Madrid day: report_sales_by_product_shop,
 * daily_shop_sales, daily_costed_sales, daily_spoilage, daily_price_mismatches, the 3 shops,
 * the stock of the products sold, and what is not known (tills off, days a shop was shut,
 * stock_currency).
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

const NamesSchema = z.array(z.object({ id: DbId, name: z.string() }));
const HolidayRowsSchema = z.array(z.object({ event_name: z.string() }));

/** daily_costed_sales(): the takings and unrounded margin of the lines with a known cost. */
export const CostedRowsSchema = z.array(z.object({ shop_id: DbInt, cost_known_revenue: DbNum, margin: DbNum, lines_without_cost: DbInt }));

/** daily_spoilage(day): merma written off per shop × product, grams > 0. */
const SpoilageRowsSchema = z.array(z.object({ shop_id: DbInt, product_id: DbId, product_name: z.string(), grams: DbInt }));

/** `units_sold`: a product sold by unit, whose grams are 0. */
export type NightlySalesRow = z.output<typeof SalesRowsSchema>[number] & { units_sold?: number };
export type NightlyDailyRow = z.output<typeof DailyRowsSchema>[number];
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
  daily: readonly NightlyDailyRow[];
  /** The base of margin %. A shop missing here (hand-built inputs) takes it from the rounded rows. */
  costed?: readonly CostedRow[];
  spoilage: readonly NightlySpoilageRow[];
  /** Shops whose sales of the day are not known: till off, no ticket, not shut. */
  unknownShops?: readonly number[];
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
  daily: readonly NightlyDailyRow[],
  productIds: readonly string[],
  switches: readonly FeatureOverride[],
): Promise<Pick<NightlyInputs, "unknownShops" | "partDayShops" | "unknownStock">> {
  const [currency, partDays, closingDays, notOpened, holidays] = await Promise.all([
    loadStockCurrency(client, date),
    loadPartDays(client, switches),
    loadClosingDays(client),
    loadNotOpened(client, date, date),
    client.from("calendar_events").select("event_name").eq("event_date", date).eq("shops_closed", true),
  ]);
  const holiday = readRows("calendar_events.closed", HolidayRowsSchema, holidays).length > 0;
  const tillOff = new Set(tillOffShops(switches));
  const shut = (shopId: number) => holiday || closesWeekly(closingDays, shopId, date) || notOpened.some((n) => n.shop_id === shopId);
  const sold = new Set(daily.filter((d) => d.tickets > 0).map((d) => d.shop_id));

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
    unknownShops: shops.map((s) => s.id).filter((id) => (tillOff.has(id) || partDay.has(id)) && !sold.has(id) && !shut(id)),
    partDayShops: [...partDay],
    unknownStock,
  };
}

/**
 * `priceMismatches: false` (the switch "Aviso de precios distintos" is off) leaves that section
 * out. `overrides`: the feature switches in force, when the caller has them.
 */
export async function loadNightlyInputs(
  client: ServiceClient,
  date: string,
  options: { priceMismatches?: boolean; overrides?: readonly FeatureOverride[] } = {},
): Promise<NightlyInputs> {
  const switches = options.overrides ?? (await loadFeatureOverrides(client));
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

  // The rows above are of weighed goods. Money in the tickets beyond them is goods sold by unit: asked for only then.
  const byUnit = sumEur(daily.map((d) => d.revenue)) > sumEur(sales.map((r) => r.revenue)) ? await loadUnitSales(client, date) : [];

  // The report shows unsold stock only for the products sold today.
  const soldIds = [...new Set(sales.map((r) => r.product_id))].sort();
  const [inventory, unknowns] = await Promise.all([
    soldIds.length === 0 ? [] : loadSoldInventory(client, soldIds),
    loadUnknowns(client, date, shops, daily, soldIds, switches),
  ]);

  // daily_spoilage is of weighed goods; what was thrown away by unit stands in the shops' entries.
  const thrownByUnit = isOn(switches, "packaged_goods") ? await loadUnitWaste(client, date) : [];

  return { date, shops, sales: [...sales, ...byUnit], inventory, daily, costed, spoilage: [...spoilage.filter((r) => r.grams > 0), ...thrownByUnit], priceMismatches, ...unknowns };
}

async function loadUnitWaste(client: ServiceClient, date: string): Promise<NightlySpoilageRow[]> {
  const { shops } = await callRpc(client, "closing_overview", { p_day: date }, ClosingOverviewSchema);
  const entries = shops.flatMap((s) => s.waste.flatMap((w) => (w.units !== null && w.voided_at === null ? [{ shop_id: s.shop_id, product_id: w.product_id, units: w.units }] : [])));
  if (entries.length === 0) return [];
  const names = readRows("products.names", NamesSchema, await client.from("products").select("id, name").in("id", [...new Set(entries.map((e) => e.product_id))]));
  return entries.map((e) => ({ ...e, product_name: names.find((n) => n.id === e.product_id)?.name ?? "", grams: 0 }));
}

/** What each shop sold by unit: its units, no grams. */
async function loadUnitSales(client: ServiceClient, date: string): Promise<NightlySalesRow[]> {
  const rows = await callRpc(client, "product_day_sales", { p_day: date }, ProductDaysSchema);
  return rows
    .filter((r) => r.sold_by === "unit")
    .map((r) => ({
      product_id: r.product_id,
      product_name: r.product_name,
      category_bracket: r.category_bracket,
      shop_id: r.shop_id,
      grams_sold: 0,
      units_sold: r.units_sold ?? 0,
      revenue: r.revenue,
      cost_eur: r.cost_eur ?? 0,
      gross_margin_eur: r.gross_margin_eur ?? 0,
      lines_without_cost: r.lines_without_cost,
      cost_known_revenue: r.cost_known_revenue ?? 0,
    }));
}
