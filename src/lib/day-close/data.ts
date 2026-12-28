import "server-only";
import { z } from "zod";
import { loadClosingDays } from "@/lib/closing-days-data";
import { PaymentMethodSchema } from "@/lib/contracts";
import { CostedRowsSchema, type NightlyDailyRow, type NightlySalesRow, type NightlySpoilageRow } from "@/lib/reports/nightly-data";
import { PriceMismatchRowsSchema } from "@/lib/reports/price-mismatch";
import type { Shop } from "@/lib/shops";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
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

const CurrencySchema: z.ZodType<DayCloseRaw["currency"]> = z.object({
  shops: z.array(z.object({ shop_id: DbInt, gap_before: z.iso.date().nullable(), gap_on_day: z.boolean() })),
  since: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date() })),
});

const DayCloseSchema: z.ZodType<Omit<DayCloseRaw, "currency" | "closingDays">> = z.object({
  sales: z.array(SalesRow),
  daily: z.array(DailyRow),
  costed: CostedRowsSchema,
  spoilage: z.array(SpoilageRow),
  price_mismatches: PriceMismatchRowsSchema,
  price_differences: z.array(
    z.object({ shop_id: DbInt, product_id: DbId, sold_price_per_kg: DbNum, list_price_per_kg: DbNum, difference: DbNum }),
  ),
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
    }),
  ),
  other_movements: z.array(z.object({ shop_id: DbInt, product_id: DbId, kind: z.string(), grams: DbInt })),
  received_records: z.array(z.object({ shop_id: DbInt, product_id: DbId, grams: DbInt })),
  transfer_records: z.array(z.object({ shop_id: DbInt, product_id: DbId, in_grams: DbInt, out_grams: DbInt })),
  unpublished: z.array(z.object({ shop_id: DbInt, product_id: DbId, crates: DbInt })),
  products: z.array(z.object({ id: DbId, name: z.string(), category_bracket: z.string(), default_crate_weight_grams: DbInt })),
});

/** The rows behind one day, and the shops they are about. */
export async function readDayClose(client: ServiceClient, day: string): Promise<{ shops: Shop[]; raw: DayCloseRaw }> {
  const [raw, currency, closingDays, shops] = await Promise.all([
    callRpc(client, "day_close", { p_day: day, p_report_time: REPORT_TIME }, DayCloseSchema),
    callRpc(client, "stock_currency", { p_day: day }, CurrencySchema),
    loadClosingDays(client),
    loadShops(client),
  ]);
  return { shops, raw: { ...raw, currency, closingDays, spoilage: raw.spoilage.filter((r) => r.grams > 0) } };
}

export async function loadDayClose(client: ServiceClient, day: string, options: DayCloseOptions = {}): Promise<DayCloseView> {
  const { shops, raw } = await readDayClose(client, day);
  return buildDayClose(day, shops, raw, options);
}
