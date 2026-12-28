import "server-only";
import { z } from "zod";
import { categoryRate } from "../admin/rates";
import { CategoryBracketSchema, IvaRateSchema, MAX_DRAFT_CANDIDATES, UuidSchema, type CategoryBracket, type IvaRate } from "../contracts";
import { parseInput } from "../errors";
import { readRows } from "../supabase/read";
import { callRpc } from "../supabase/rpc-errors";
import type { ServiceClient } from "../supabase/server";
import { DbInt, firstIfArray } from "../supabase/values";
import { IngestPayloadSchema, IngestResultSchema, type IngestPayload, type IngestResult } from "./invoice-ingest";

/**
 * Database access of the AI module (service-role client, callers are authorized
 * owners). Reads go through readRows, the RPC through callRpc: both throw (DbError,
 * or AppError for the RPC's own codes), never return a degraded answer.
 */

export const MAX_EXISTING_PRODUCTS = 500;
/** Published lines with crates still on the van stay crate-scan candidates this long (no `ids` given). */
export const OPEN_PUBLISHED_LOOKBACK_DAYS = 7;
/** Recently published rows read per scan to find the few with crates left. */
export const MAX_PUBLISHED_ROWS_SCANNED = 1_000;
const DAY_MS = 86_400_000;

const ProductNameRowsSchema = z.array(
  z.object({ name: z.string(), category_bracket: CategoryBracketSchema.nullish(), iva_percent: DbInt.pipe(IvaRateSchema).nullish(), is_active: z.boolean().nullish() }),
);

export interface ExistingProduct {
  name: string;
  /** null = nobody has said it: a product never published outside fruit, vegetables and greens. */
  iva: IvaRate | null;
}

/** Existing products (active or not), most recently updated first. Throws DbError. */
export async function loadExistingProducts(client: ServiceClient): Promise<ExistingProduct[]> {
  const query = client.from("products").select("name, category_bracket, iva_percent, is_active").order("updated_at", { ascending: false }).limit(MAX_EXISTING_PRODUCTS);
  return readRows("products.names", ProductNameRowsSchema, await query).map((r) => {
    const known = r.is_active === true || (r.category_bracket != null && categoryRate(r.category_bracket) !== null);
    return { name: r.name, iva: known ? (r.iva_percent ?? null) : null };
  });
}

/** Calls RPC ingest_parsed_invoice with a validated payload and returns its parsed jsonb result. */
export async function ingestParsedInvoice(client: ServiceClient, payload: IngestPayload): Promise<IngestResult> {
  const input = parseInput(IngestPayloadSchema, payload, "Los datos leídos de la factura no son válidos para guardarla. Revísala y vuelve a escanearla.");
  return callRpc(client, "ingest_parsed_invoice", { p_payload: input }, IngestResultSchema);
}

const ProductEmbedSchema = z.object({ name: z.string(), category_bracket: CategoryBracketSchema });

const CandidateLineRowsSchema = z.array(
  z.object({
    id: UuidSchema,
    product_id: UuidSchema,
    raw_product_name: z.string(),
    brand_name: z.string().nullable(),
    crates_bought: DbInt,
    crates_unloaded: DbInt,
    // PostgREST embeds a many-to-one relation as an object; tolerate the array form too.
    products: z.union([ProductEmbedSchema, z.array(ProductEmbedSchema)]).nullable(),
    invoices: z.preprocess(firstIfArray, z.object({ invoice_date: z.string() }).nullish()),
  }),
);
type CandidateLineRow = z.infer<typeof CandidateLineRowsSchema>[number];

const CANDIDATE_COLUMNS = "id, product_id, raw_product_name, brand_name, crates_bought, crates_unloaded, products(name, category_bracket), invoices(invoice_date)";

export interface DraftCandidate {
  invoice_line_id: string;
  product_id: string;
  product_name: string;
  category_bracket: CategoryBracket;
  raw_product_name: string;
  brand_name: string | null;
  crates_bought: number;
  crates_unloaded: number;
  remaining_unallocated_crates: number;
  invoice_date?: string;
}

function toCandidates(rows: readonly CandidateLineRow[]): DraftCandidate[] {
  const out: DraftCandidate[] = [];
  for (const row of rows) {
    const product = Array.isArray(row.products) ? (row.products[0] ?? null) : row.products;
    const remaining = row.crates_bought - row.crates_unloaded;
    if (!product || remaining <= 0) continue;
    out.push({
      invoice_line_id: row.id,
      product_id: row.product_id,
      product_name: product.name,
      category_bracket: product.category_bracket,
      raw_product_name: row.raw_product_name,
      brand_name: row.brand_name,
      crates_bought: row.crates_bought,
      crates_unloaded: row.crates_unloaded,
      remaining_unallocated_crates: remaining,
      ...(row.invoices ? { invoice_date: row.invoices.invoice_date } : {}),
    });
  }
  return out;
}

/**
 * Invoice lines that still have crates to unload (crates_unloaded < crates_bought):
 *  - draft lines, newest first;
 *  - then PUBLISHED lines: the owner may push prices before the van has visited every
 *    shop, and record_unloading_event posts those crates to the ledger at once.
 *
 * `ids` (the owner's workspace list) restricts both. Without `ids`, or with more ids than
 * MAX_DRAFT_CANDIDATES (a backlog that large restricts nothing: the answer is capped at
 * that many candidates anyway, and the id filter would not fit in a request URL), every
 * draft and the lines published in the last OPEN_PUBLISHED_LOOKBACK_DAYS are considered,
 * so a scan never fails because of the backlog's size.
 * PostgREST cannot compare two columns, so "crates left" is filtered here. Throws DbError.
 */
export async function loadDraftCandidates(client: ServiceClient, ids: readonly string[] | null, now: Date = new Date()): Promise<DraftCandidate[]> {
  const only = ids !== null && ids.length > 0 && ids.length <= MAX_DRAFT_CANDIDATES ? [...ids] : null;
  let drafts = client.from("invoice_lines").select(CANDIDATE_COLUMNS).eq("status", "draft");
  // Crates taken off the list of leftovers are no longer expected.
  let published = client.from("invoice_lines").select(CANDIDATE_COLUMNS).eq("status", "published").is("leftover_closed_at", null);
  if (only) {
    drafts = drafts.in("id", only);
    published = published.in("id", only);
  } else {
    published = published.gte("published_at", new Date(now.getTime() - OPEN_PUBLISHED_LOOKBACK_DAYS * DAY_MS).toISOString());
  }
  const [draftRows, publishedRows] = await Promise.all([
    drafts.order("created_at", { ascending: false }).limit(MAX_DRAFT_CANDIDATES),
    published.order("published_at", { ascending: false }).limit(MAX_PUBLISHED_ROWS_SCANNED),
  ]);
  const candidates = [
    ...toCandidates(readRows("invoice_lines.drafts", CandidateLineRowsSchema, draftRows)),
    ...toCandidates(readRows("invoice_lines.published", CandidateLineRowsSchema, publishedRows)),
  ];
  return candidates.slice(0, MAX_DRAFT_CANDIDATES);
}
