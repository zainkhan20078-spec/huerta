import "server-only";
import { z } from "zod";
import { loadClosingDays, loadNotOpened } from "@/lib/closing-days-data";
import { loadDrawers } from "@/lib/admin/cash-data";
import { PaymentMethodSchema, SHOP_IDS, type ShopId } from "@/lib/contracts";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { CostedRowsSchema, type NightlyDailyRow, type NightlySalesRow, type NightlySpoilageRow } from "@/lib/reports/nightly-data";
import { PriceMismatchRowsSchema } from "@/lib/reports/price-mismatch";
import { nightMessageTime } from "@/lib/reports/night-data";
import type { Shop } from "@/lib/shops";
import { ProductDaysSchema, ShopDaysSchema } from "@/lib/shop-day";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { loadPartDays, loadStockCurrency, tillOffShops } from "@/lib/shop-facts";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { madridToday } from "@/lib/time";
import { buildDayClose, type DayCloseOptions, type DayCloseRaw } from "./build";
import { REPORT_TIME, type DayCloseView } from "./types";

/**
 * The one read of /admin/cierre: day_close(day) (one jsonb value, so PostgREST's row cap does
 * not apply) and the shop names. A failed read or an unexpected shape throws.
 */

/** A money sum over no costed line comes back null from SQL: it adds nothing (as in nightly-data.ts). */
const DbSum = DbNum.nullable().transform((v) => v ?? 0);

const SalesRow: z.ZodType<NightlySalesRow> = z.object({
  product_id: DbId,
  product_name: z.string(),
  category_bracket: z.string(),
  shop_id: DbInt,
  grams_sold: DbInt,
  revenue: DbNum,
  cost_eur: DbSum,
  gross_margin_eur: DbSum,
  lines_without_cost: DbInt,
  cost_known_revenue: DbSum,
});

const DailyRow: z.ZodType<NightlyDailyRow> = z.object({
  shop_id: DbInt,
  tickets: DbInt,
  line_items: DbInt,
  revenue: DbNum,
  avg_basket: DbSum,
  gross_margin_eur: DbSum,
});

const SpoilageRow: z.ZodType<NightlySpoilageRow> = z.object({ shop_id: DbInt, product_id: DbId, product_name: z.string(), grams: DbInt });

const DayCloseSchema: z.ZodType<Omit<DayCloseRaw, "currency" | "closingDays" | "current" | "tillOff" | "partDays" | "notOpened" | "typesTotals">> = z.object({
  days: ShopDaysSchema,
  products_sold: ProductDaysSchema,
  sales: z.array(SalesRow),
  daily: z.array(DailyRow),
  costed: CostedRowsSchema,
  spoilage: z.array(SpoilageRow),
  price_mismatches: PriceMismatchRowsSchema,
  price_differences: z.array(
    z.object({ shop_id: DbInt, product_id: DbId, sold_price_per_kg: DbNum, list_price_per_kg: DbNum, difference: DbNum }),
  ),
  other_price_differences: z
    .array(z.object({ source: z.enum(["till", "scale"]), shop_id: DbInt, product_id: DbId, units: DbInt.nullable(), amount: DbNum, list_amount: DbNum }))
    .optional(),
  payments: z.array(z.object({ shop_id: DbInt, payment_method: PaymentMethodSchema, tickets: DbInt, total: DbNum })),
  closures: z.array(z.string()),
  late_sales: z.array(z.object({ shop_id: DbInt, tickets: DbInt, total: DbNum, later_day_tickets: DbInt })),
  stock: z.array(
    z.object({
      shop_id: DbInt,
      product_id: DbId,
      opening_grams: DbInt,
      received_grams: DbInt,
      transfer_in_grams: DbInt,
      transfer_out_grams: DbInt,
      sold_grams: DbInt,
      waste_grams: DbInt,
      closing_grams: DbInt,
      units: z.object({ opening: DbInt, received: DbInt, transfer_in: DbInt, transfer_out: DbInt, sold: DbInt, waste: DbInt, count: DbInt, closing: DbInt }).nullish(),
    }),
  ),
  other_movements: z.array(z.object({ shop_id: DbInt, product_id: DbId, kind: z.string(), grams: DbInt })),
  received_records: z.array(z.object({ shop_id: DbInt, product_id: DbId, grams: DbInt, units: DbInt.nullish() })),
  transfer_records: z.array(z.object({ shop_id: DbInt, product_id: DbId, in_grams: DbInt, out_grams: DbInt, in_units: DbInt.nullish(), out_units: DbInt.nullish() })),
  unpublished: z.array(z.object({ shop_id: DbInt, product_id: DbId, crates: DbInt })),
  products: z.array(z.object({ id: DbId, name: z.string(), category_bracket: z.string(), default_crate_weight_grams: DbInt })),
});

export interface LoadDayCloseOptions extends DayCloseOptions {
  /** The feature switches in force, when the caller has them already. */
  overrides?: readonly FeatureOverride[];
}

/** The rows behind one day, and the shops they are about. */
export async function readDayClose(client: ServiceClient, day: string, { overrides, now = new Date() }: LoadDayCloseOptions = {}): Promise<{ shops: Shop[]; raw: DayCloseRaw; reportTime: string | null }> {
  const today = madridToday(now);
  const switches = overrides ?? (await loadFeatureOverrides(client));
  const reportTime = await nightMessageTime(client, day);
  const [raw, currency, current, closingDays, shops, notOpened, partDays] = await Promise.all([
    callRpc(client, "day_close", { p_day: day, p_report_time: reportTime ?? REPORT_TIME }, DayCloseSchema),
    loadStockCurrency(client, day),
    day === today ? undefined : loadStockCurrency(client, today),
    loadClosingDays(client),
    loadShops(client),
    loadNotOpened(client, day, day),
    loadPartDays(client, switches),
  ]);
  return {
    reportTime,
    shops,
    raw: {
      ...raw,
      currency,
      current: current && { day: today, currency: current },
      closingDays,
      tillOff: tillOffShops(switches),
      typesTotals: SHOP_IDS.filter((shop) => isOn(switches, "scale_sales", shop)),
      partDays,
      notOpened: notOpened.map((n) => n.shop_id),
      spoilage: raw.spoilage.filter((r) => r.grams > 0),
    },
  };
}

export async function loadDayClose(client: ServiceClient, day: string, options: LoadDayCloseOptions = {}): Promise<DayCloseView> {
  const switches = options.overrides ?? (await loadFeatureOverrides(client));
  const { shops, raw, reportTime } = await readDayClose(client, day, { ...options, overrides: switches });
  const view = { ...buildDayClose(day, shops, raw, options), reportTime };
  if (!isOn(switches, "cash_count")) return view;
  return { ...view, drawer: await loadDrawers(client, day, view.shops.map((s) => ({ id: s.id, counts: isOn(switches, "cash_count", s.id as ShopId) }))) };
}
