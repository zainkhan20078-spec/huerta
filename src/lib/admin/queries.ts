import "server-only";
import { z } from "zod";
import { WEEKLY_CLOSURE_NAME } from "@/lib/closing-days";
import { loadClosingDays, loadNotOpened } from "@/lib/closing-days-data";
import { isPublicDemo } from "@/lib/public-demo/config";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { PriceMismatchRowsSchema } from "@/lib/reports/price-mismatch";
import { CostedRowsSchema } from "@/lib/reports/nightly-data";
import { DbInt } from "@/lib/supabase/values";
import type { Shop } from "@/lib/shops";
import { addDays, madridToday } from "@/lib/time";
import { buildDashboardDays, DASHBOARD_DAYS } from "./dashboard";
import { compareDrafts } from "./drafts";
import {
  DailySalesRowSchema,
  DRAFT_LINES_SELECT,
  DraftRowSchema,
  mapDailySalesRows,
  mapDraftRow,
  mapTransferRows,
  openPublishedLines,
  openPublishedSince,
  TRANSFERS_SELECT,
  TransferRowSchema,
} from "./query-parsers";
import type { DashboardDto, DraftWorkspaceDto, TransferDto } from "./types";

/**
 * Read models for the owner pages. Callers (pages) have already run requireOwnerPage().
 * Every read goes through readRows / callRpc: a failed query or an unexpected row shape
 * throws DbError, and the page's error boundary (src/app/admin/error.tsx) shows it.
 */

const MAX_DRAFT_LINES = 1000;
/** Newest published lines scanned for leftover crates (PostgREST max_rows is 1000). */
const MAX_RECENT_PUBLISHED_LINES = 1000;
/** The public demo's database shares the web server's CPU, and a day's deliveries are fewer than this. */
const DEMO_RECENT_PUBLISHED_LINES = 150;
const MAX_TRANSFERS = 100;
/** How long a decided transfer keeps its place on the dashboard, so nothing moves under the hand that decided it. */
const DECIDED_SHOWN_MINUTES = 10;

const DraftRowsSchema = z.array(DraftRowSchema);
const DailySalesRowsSchema = z.array(DailySalesRowSchema);
const CostedSalesRowsSchema = z.array(CostedRowsSchema.element.extend({ day: z.iso.date() }));
const TransferRowsSchema = z.array(TransferRowSchema);
const ClosureRowsSchema = z.array(z.object({ event_date: z.iso.date(), event_name: z.string() }));

/**
 * Draft invoice lines with product/supplier/invoice info and their unloading events,
 * plus the lines published in the last OPEN_PUBLISHED_WINDOW_DAYS that still have
 * crates to unload (`openPublished`: unloadable, but not price cards).
 */
export async function loadDraftWorkspace(now: Date = new Date()): Promise<DraftWorkspaceDto> {
  const db = getServiceClient();
  const [shops, drafts, published] = await Promise.all([
    loadShops(db),
    db.from("invoice_lines").select(DRAFT_LINES_SELECT).eq("status", "draft").order("created_at", { ascending: true }).limit(MAX_DRAFT_LINES),
    db
      .from("invoice_lines")
      .select(DRAFT_LINES_SELECT)
      .eq("status", "published")
      .gte("published_at", openPublishedSince(now))
      .order("published_at", { ascending: false })
      .limit(isPublicDemo() ? DEMO_RECENT_PUBLISHED_LINES : MAX_RECENT_PUBLISHED_LINES),
  ]);
  return {
    drafts: readRows("invoice_lines.drafts", DraftRowsSchema, drafts).map(mapDraftRow),
    openPublished: openPublishedLines(readRows("invoice_lines.open_published", DraftRowsSchema, published).map(mapDraftRow)).sort(compareDrafts),
    shops,
  };
}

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
