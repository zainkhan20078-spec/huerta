import "server-only";
import { z } from "zod";
import type { Session } from "@/lib/auth/session";
import { ProductSchema, StockTransferSchema, type Product, type ShopId, type StockTransfer } from "@/lib/contracts";
import { AppError } from "@/lib/errors";
import { overridesInForce } from "@/lib/features/server";
import { isOn } from "@/lib/features/resolve";
import { withholdFromTill } from "@/lib/features/till";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { ClosingInfoSchema, type ClosingInfo } from "@/lib/closing/types";
import { log } from "@/lib/log";
import { byName } from "@/lib/names";
import { InventorySnapshotSchema, type PosInventoryResponse } from "./schemas";
import { TillSnapshotSchema, weighedOnly, type TillPollResponse, type TillSnapshot } from "./till-poll";

/**
 * Server-side POS reads (service role, after the caller has been authorized).
 * Shared by the /pos/[shopId] page (initial render) and GET /api/pos/inventory
 * (polling / reconciliation) so both always return the same shape.
 * Every read throws DbError when the database fails or answers an unexpected shape.
 */

const PRODUCT_COLUMNS =
  "id, name, category_bracket, image_url, default_crate_weight_grams, current_retail_price_per_kg, is_promo, is_active, updated_at, sold_by, units_per_case, unit_price, offer_units, offer_price, min_units";
const TRANSFER_COLUMNS = "id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, units_amount, status, requested_at, resolved_at, requested_by, resolution_note";

/** Resolved transfers stay visible on the tills for this long. */
const RESOLVED_TRANSFER_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TRANSFERS = 200;

async function loadActiveProducts(db: ServiceClient): Promise<Product[]> {
  const query = db.from("products").select(PRODUCT_COLUMNS).eq("is_active", true).order("name");
  // In Spanish order: the database may put "Ñame" and "Rábano" after "Zanahoria" (it does in the demos).
  return readRows("products.active", z.array(ProductSchema), await query).sort((a, b) => byName(a.name, b.name));
}

/** The stock, the feature switches and one shop's closing in one call, so the till's poll makes no extra request. */
async function loadSnapshot(db: ServiceClient, shopId: ShopId | null): Promise<TillSnapshot> {
  try {
    return await callRpc(db, "till_snapshot", shopId === null ? {} : { p_shop_id: shopId }, TillSnapshotSchema);
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== "NOT_DEPLOYED") throw err;
    // A database without the closing: as before it. Without the feature switches: the stock alone, the tills keep theirs.
    return shopId === null ? callRpc(db, "inventory_snapshot", {}, InventorySnapshotSchema) : loadSnapshot(db, null);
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
 * For a page opened before goods were sold by unit: they are left out, because one row it cannot read fails its
 * whole poll, and it would have no stock and no price updates.
 */
export async function loadPosInventory(db: ServiceClient, session: Session, now: Date): Promise<PosInventoryResponse> {
  const { products, inventory, max_ledger_id, transfers, features } = weighedOnly(await loadPoll(db, session, now, null));
  return { products, inventory, max_ledger_id, transfers, ...(features === undefined ? {} : { features }) };
}

/** A shop's closing as of `day`, up to 30 days back. It never stops the stock: null when it cannot be read. */
async function loadClosingOf(db: ServiceClient, shopId: ShopId, day: string): Promise<ClosingInfo | null> {
  try {
    return await callRpc(db, "closing_info", { p_shop_id: shopId, p_day: day }, ClosingInfoSchema);
  } catch (err) {
    log.error("pos.poll.closing_of_day_unavailable", { shop_id: shopId, day }, err);
    return null;
  }
}

/**
 * For a till that says its shop: everything, with that shop's closing. The caller has checked that the session
 * may see it. `day`: the owner is looking at that day's closing instead of today's.
 */
export async function loadTillPoll(db: ServiceClient, session: Session, shopId: ShopId, now: Date, day?: string): Promise<TillPollResponse> {
  if (day === undefined) return loadPoll(db, session, now, shopId);
  const [poll, closing] = await Promise.all([loadPoll(db, session, now, shopId), loadClosingOf(db, shopId, day)]);
  return { ...poll, closing };
}

async function loadPoll(db: ServiceClient, session: Session, now: Date, shopId: ShopId | null): Promise<TillPollResponse> {
  const [products, snapshot, transfers] = await Promise.all([loadActiveProducts(db), loadSnapshot(db, shopId), loadRecentTransfers(db, session, now)]);
  const shared = snapshot.features?.overrides;
  const overrides = overridesInForce(shared);
  const { rows, closing, server_time } = snapshot;
  // As withholdFromTill() does for the weighed rows, whose type is all it takes.
  const inventory = session.role === "staff" && !isOn(overrides, "other_shop_stock", session.shopId) ? rows.filter((row) => row.shop_id === session.shopId) : rows;
  const shown = withholdFromTill({ products, inventory: [], max_ledger_id: snapshot.max_ledger_id, transfers }, session, overrides);
  return {
    ...shown,
    inventory,
    ...(shared === undefined ? {} : { features: overrides }),
    ...(closing === undefined ? {} : { closing }),
    ...(server_time === undefined ? {} : { server_time }),
  };
}
