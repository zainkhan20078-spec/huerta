import "server-only";
import { z } from "zod";
import { byName } from "@/lib/names";
import { PriceBookSchema } from "@/lib/price-book";
import { isPublicDemo } from "@/lib/public-demo/config";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { DbId, DbInt, firstIfArray } from "@/lib/supabase/values";
import { compareDrafts } from "./drafts";
import { bringBackSince } from "./leftovers";
import { DRAFT_LINES_SELECT, DraftRowSchema, mapDraftRow, openPublishedLines, openPublishedSince } from "./query-parsers";
import type { DraftWorkspaceDto } from "./types";

/**
 * What the unloading page reads; the dashboard's reads are in dashboard-data.ts. The page has
 * already run requireOwnerPage(). Every read goes through readRows: a failed query or an
 * unexpected row shape throws DbError, and the page's error boundary (src/app/admin/error.tsx) shows it.
 */

const MAX_DRAFT_LINES = 1000;
/** Newest published lines with crates still to unload (PostgREST max_rows is 1000). */
const MAX_OPEN_PUBLISHED_LINES = 1000;
/** The public demo's database shares the web server's CPU, and a day's deliveries are fewer than this. */
const DEMO_OPEN_PUBLISHED_LINES = 150;
const MAX_CLEARED_LINES = 100;

const DraftRowsSchema = z.array(DraftRowSchema);
const ClearedRowsSchema = z.array(
  z.object({
    id: DbId,
    crates_left: DbInt,
    leftover_closed_at: z.string(),
    leftover_closed_reason: z.enum(["not_arrived", "entry_error", "cleared"]),
    products: z.preprocess(firstIfArray, z.object({ name: z.string() })),
  }),
);
const IdRowsSchema = z.array(z.object({ id: DbId }));

/**
 * Draft invoice lines with product/supplier/invoice info and their unloading events, plus the
 * published lines that still have crates to unload (`openPublished`: unloadable, not price cards).
 * With `purchaseCheck` off those are the last OPEN_PUBLISHED_WINDOW_DAYS only; with it on, all of
 * them until he takes them off.
 */
export async function loadDraftWorkspace(now: Date = new Date(), { purchaseCheck = true }: { purchaseCheck?: boolean } = {}): Promise<DraftWorkspaceDto> {
  const db = getServiceClient();
  let openQuery = db.from("invoice_lines").select(DRAFT_LINES_SELECT).eq("status", "published").gt("crates_left", 0).is("leftover_closed_at", null);
  if (!purchaseCheck) openQuery = openQuery.gte("published_at", openPublishedSince(now));
  const [shops, drafts, published, products, cleared, scanned] = await Promise.all([
    loadShops(db),
    db.from("invoice_lines").select(DRAFT_LINES_SELECT).eq("status", "draft").order("created_at", { ascending: true }).limit(MAX_DRAFT_LINES),
    openQuery.order("published_at", { ascending: false }).limit(isPublicDemo() ? DEMO_OPEN_PUBLISHED_LINES : MAX_OPEN_PUBLISHED_LINES),
    callRpc(db, "price_book", {}, PriceBookSchema),
    db
      .from("invoice_lines")
      .select("id, crates_left, leftover_closed_at, leftover_closed_reason, products(name)")
      .gte("leftover_closed_at", bringBackSince(now))
      .order("leftover_closed_at", { ascending: false })
      .limit(MAX_CLEARED_LINES),
    // One crate of a scanned invoice ever unloaded: the crate scan is in use here.
    db.from("invoice_lines").select("id, invoices!inner(source)").eq("invoices.source", "ai").gt("crates_unloaded", 0).limit(1),
  ]);
  const book = new Map(products.map((p) => [p.product_id, p]));
  const lines = (label: string, result: Parameters<typeof readRows>[2]) => readRows(label, DraftRowsSchema, result).map((row) => mapDraftRow(row, book.get(row.product_id)));
  return {
    drafts: lines("invoice_lines.drafts", drafts),
    openPublished: openPublishedLines(lines("invoice_lines.open_published", published)).sort(compareDrafts),
    shops,
    // The database may sort accented names last (it does in the demos): Spanish order, as in the other lists.
    products: [...products].sort((a, b) => byName(a.name, b.name)),
    cleared: purchaseCheck
      ? readRows("invoice_lines.cleared", ClearedRowsSchema, cleared).map((r) => ({
          invoice_line_id: r.id,
          product_name: r.products.name,
          crates: r.crates_left,
          reason: r.leftover_closed_reason,
          closed_at: r.leftover_closed_at,
        }))
      : [],
    cratesEverScanned: readRows("invoice_lines.scanned", IdRowsSchema, scanned).length > 0,
  };
}
