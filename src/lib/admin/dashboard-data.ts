import "server-only";
import { z } from "zod";
import { WEEKLY_CLOSURE_NAME } from "@/lib/closing-days";
import { loadClosingDays, loadNotOpened } from "@/lib/closing-days-data";
import { isShopId, TRANSFER_STATUSES } from "@/lib/contracts";
import { CostedRowsSchema } from "@/lib/reports/nightly-data";
import { PriceMismatchRowsSchema } from "@/lib/reports/price-mismatch";
import type { Shop } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { DbId, DbInt, DbNum, firstIfArray } from "@/lib/supabase/values";
import { addDays, madridToday } from "@/lib/time";
import { buildDashboardDays, DASHBOARD_DAYS, type DailyShopSalesDto, type DashboardDto, type TransferDto } from "./dashboard";

/**
 * What the dashboard reads. Its page has already run requireOwnerPage(). Every read goes through
 * readRows / callRpc: a failed query or an unexpected row shape throws DbError, and the page's
 * error boundary (src/app/admin/error.tsx) shows it.
 */

const MAX_TRANSFERS = 100;
/** How long a decided transfer keeps its place on the dashboard, so nothing moves under the hand that decided it. */
const DECIDED_SHOWN_MINUTES = 10;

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
 * Rows of daily_shop_sales(); shops outside 1..3 are ignored. The margin is summed over the
 * lines that have a cost: of a day without any, it is not known (null), never 0 €.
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
      gross_margin_eur: r.gross_margin_eur,
    });
  }
  return out;
}

export const TRANSFERS_SELECT = "id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, status, requested_at, requested_by, products(name)";

export const TransferRowSchema = z.object({
  id: DbId,
  from_shop_id: DbInt,
  to_shop_id: DbInt,
  product_id: DbId,
  crates_requested: DbInt,
  /** null: goods sold by unit. */
  grams_amount: DbInt.nullable(),
  status: z.enum(TRANSFER_STATUSES),
  requested_at: z.string(),
  requested_by: z.string().nullable(),
  products: z.preprocess(firstIfArray, z.object({ name: z.string() }).nullable()).optional(),
});

/** Transfer requests. Rows naming a shop outside 1..3 are ignored, and those in units until the tills sell goods by unit. */
export function mapTransferRows(rows: ReadonlyArray<z.infer<typeof TransferRowSchema>>): TransferDto[] {
  const out: TransferDto[] = [];
  for (const r of rows) {
    const from = r.from_shop_id;
    const to = r.to_shop_id;
    if (!isShopId(from) || !isShopId(to) || r.grams_amount === null) continue;
    out.push({
      id: r.id,
      from_shop_id: from,
      to_shop_id: to,
      product_id: r.product_id,
      product_name: r.products?.name ?? "Producto",
      crates_requested: r.crates_requested,
      grams_amount: r.grams_amount,
      requested_at: r.requested_at,
      requested_by: r.requested_by,
      status: r.status,
    });
  }
  return out;
}

const DailySalesRowsSchema = z.array(DailySalesRowSchema);
const CostedSalesRowsSchema = z.array(CostedRowsSchema.element.extend({ day: z.iso.date() }));
const TransferRowsSchema = z.array(TransferRowSchema);
const ClosureRowsSchema = z.array(z.object({ event_date: z.iso.date(), event_name: z.string() }));

/** §S7: the transfers that wait for the owner, oldest first, and among them the ones just decided. Quick, and apart from loadDashboard: the page waits for it. */
export async function loadTransfers(now: Date = new Date()): Promise<{ shops: Shop[]; transfers: TransferDto[] }> {
  const db = getServiceClient();
  const decidedSince = new Date(now.getTime() - DECIDED_SHOWN_MINUTES * 60_000).toISOString();
  const [shops, answer] = await Promise.all([
    loadShops(db),
    db
      .from("stock_transfers")
      .select(TRANSFERS_SELECT)
      .or(`status.eq.pending,resolved_at.gte."${decidedSince}"`)
      // Requests of the same moment always in the same order.
      .order("requested_at", { ascending: true })
      .order("id")
      .limit(MAX_TRANSFERS),
  ]);
  return { shops, transfers: mapTransferRows(readRows("stock_transfers.dashboard", TransferRowsSchema, answer)) };
}

/**
 * §S7: today's sales per shop, the week before, today's price mismatches and the draft count.
 * `show` leaves out what is switched off in "Funciones": it is not even read. `tillOff`: the shops
 * whose till is off now, or was for part of today.
 */
export async function loadDashboard(now: Date = new Date(), show: { priceMismatches?: boolean; tillOff?: readonly number[] } = {}): Promise<DashboardDto> {
  const db = getServiceClient();
  const today = madridToday(now);
  const from = addDays(today, -(DASHBOARD_DAYS - 1));

  const [shops, closingDays, closures, notOpened, sales, costed, mismatches, drafts] = await Promise.all([
    loadShops(db),
    loadClosingDays(db),
    db.from("v_calendar_events").select("event_date, event_name").eq("shops_closed", true).gte("event_date", from).lte("event_date", today).order("event_name"),
    loadNotOpened(db, from, today),
    callRpc(db, "daily_shop_sales", { p_from: from, p_to: today }, DailySalesRowsSchema),
    callRpc(db, "daily_costed_sales", { p_from: from, p_to: today }, CostedSalesRowsSchema),
    show.priceMismatches === false ? Promise.resolve([]) : callRpc(db, "daily_price_mismatches", { p_day: today }, PriceMismatchRowsSchema),
    db.from("invoice_lines").select("id", { count: "exact", head: true }).eq("status", "draft"),
  ]);

  const closed = new Map<string, string>();
  for (const e of readRows("v_calendar_events.closed", ClosureRowsSchema, closures)) {
    // A holiday on the week's day off is the reason that is said.
    if (!closed.has(e.event_date) || closed.get(e.event_date) === WEEKLY_CLOSURE_NAME) closed.set(e.event_date, e.event_name);
  }
  return {
    today,
    asOf: now.toISOString(),
    shops,
    days: buildDashboardDays({ today, shops, sales: mapDailySalesRows(sales), costed, closures: closed, closingDays, tillOff: show.tillOff, notOpened }),
    priceMismatches: mismatches,
    // A head request answers with `count` instead of rows.
    draftCount: readRows("invoice_lines.draft_count", DbInt, { data: drafts.count, error: drafts.error }),
  };
}
