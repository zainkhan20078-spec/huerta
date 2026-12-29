import "server-only";
import { z } from "zod";
import type { Session } from "@/lib/auth/session";
import { ProductSchema, StockTransferSchema, type InventoryRow, type Product, type StockTransfer } from "@/lib/contracts";
import { AppError } from "@/lib/errors";
import { overridesInForce } from "@/lib/features/server";
import { withholdFromTill } from "@/lib/features/till";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { InventorySnapshotSchema, type InventorySnapshot, type PosInventoryResponse } from "./schemas";

/**
 * Server-side POS reads (service role, after the caller has been authorized).
 * Shared by the /pos/[shopId] page (initial render) and GET /api/pos/inventory
 * (polling / reconciliation) so both always return the same shape.
 * Every read throws DbError when the database fails or answers an unexpected shape.
 */

const PRODUCT_COLUMNS = "id, name, category_bracket, image_url, default_crate_weight_grams, current_retail_price_per_kg, is_promo, is_active, updated_at";
const TRANSFER_COLUMNS = "id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, status, requested_at, resolved_at, requested_by, resolution_note";

/** Resolved transfers stay visible on the tills for this long. */
const RESOLVED_TRANSFER_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TRANSFERS = 200;

async function loadActiveProducts(db: ServiceClient): Promise<Product[]> {
  const query = db.from("products").select(PRODUCT_COLUMNS).eq("is_active", true).order("name");
  return readRows("products.active", z.array(ProductSchema), await query);
}

/** The stock and the feature switches in one call, so the till's poll makes no extra request. */
async function loadInventorySnapshot(db: ServiceClient): Promise<InventorySnapshot> {
  try {
    return await callRpc(db, "till_snapshot", {}, InventorySnapshotSchema);
  } catch (err) {
    // The feature-switches migration is not applied yet: the stock alone, the tills keep their switches.
    if (err instanceof AppError && err.code === "NOT_DEPLOYED") return callRpc(db, "inventory_snapshot", {}, InventorySnapshotSchema);
    throw err;
  }
}

/**
 * PostgREST `or` filter for the transfers a session may see on the till:
 * pending ones, or resolved within the window. Staff only see transfers that
 * involve their own shop; the owner sees every shop.
 */
export function transferVisibilityFilter(session: Session, sinceIso: string): string {
  const since = `resolved_at.gte."${sinceIso}"`;
  if (session.role === "owner") return `status.eq.pending,${since}`;
  const shop = session.shopId;
  return [
    `and(from_shop_id.eq.${shop},status.eq.pending)`,
    `and(to_shop_id.eq.${shop},status.eq.pending)`,
    `and(from_shop_id.eq.${shop},${since})`,
    `and(to_shop_id.eq.${shop},${since})`,
  ].join(",");
}

async function loadRecentTransfers(db: ServiceClient, session: Session, now: Date): Promise<StockTransfer[]> {
  const sinceIso = new Date(now.getTime() - RESOLVED_TRANSFER_WINDOW_MS).toISOString();
  const query = db
    .from("stock_transfers")
    .select(TRANSFER_COLUMNS)
    .or(transferVisibilityFilter(session, sinceIso))
    .order("requested_at", { ascending: false })
    .limit(MAX_TRANSFERS);
  return readRows("stock_transfers.recent", z.array(StockTransferSchema), await query);
}

/**
 * Goods sold by unit, and their transfers, are left out until the till says it can read them. A page opened
 * before they existed cannot, and one unreadable row fails its whole poll: no stock and no price updates.
 */
function weighedOnly(products: readonly Product[], rows: InventorySnapshot["rows"]): { products: Product[]; inventory: InventoryRow[] } {
  const byUnit = new Set(rows.flatMap((row) => ("remaining_units" in row ? [row.product_id] : [])));
  return {
    products: products.filter((p) => !byUnit.has(p.id) && p.category_bracket !== "Envasados"),
    inventory: rows.flatMap((row) => ("remaining_grams" in row ? [row] : [])),
  };
}

export async function loadPosInventory(db: ServiceClient, session: Session, now: Date): Promise<PosInventoryResponse> {
  const [products, snapshot, transfers] = await Promise.all([loadActiveProducts(db), loadInventorySnapshot(db), loadRecentTransfers(db, session, now)]);
  const shared = snapshot.features?.overrides;
  const overrides = overridesInForce(shared);
  const data = { ...weighedOnly(products, snapshot.rows), max_ledger_id: snapshot.max_ledger_id, transfers: transfers.filter((t) => t.grams_amount !== null) };
  return { ...withholdFromTill(data, session, overrides), ...(shared === undefined ? {} : { features: overrides }) };
}
