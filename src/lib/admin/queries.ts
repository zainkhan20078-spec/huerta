import "server-only";
import { z } from "zod";
import { isPublicDemo } from "@/lib/public-demo/config";
import { readRows } from "@/lib/supabase/read";
import { getServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { compareDrafts } from "./drafts";
import { DRAFT_LINES_SELECT, DraftRowSchema, mapDraftRow, openPublishedLines, openPublishedSince } from "./query-parsers";
import type { DraftWorkspaceDto } from "./types";

/**
 * What the unloading page reads; the dashboard's reads are in dashboard-data.ts. The page has
 * already run requireOwnerPage(). Every read goes through readRows: a failed query or an
 * unexpected row shape throws DbError, and the page's error boundary (src/app/admin/error.tsx) shows it.
 */

const MAX_DRAFT_LINES = 1000;
/** Newest published lines scanned for leftover crates (PostgREST max_rows is 1000). */
const MAX_RECENT_PUBLISHED_LINES = 1000;
/** The public demo's database shares the web server's CPU, and a day's deliveries are fewer than this. */
const DEMO_RECENT_PUBLISHED_LINES = 150;

const DraftRowsSchema = z.array(DraftRowSchema);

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
