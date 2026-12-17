import { SHOP_IDS, type ShopId } from "./contracts";

/**
 * Shop display names. Client-safe (no database access): the rows come from
 * loadShops() in src/lib/supabase/shops.ts on the server.
 */

export interface Shop {
  id: ShopId;
  name: string;
}

type ShopRow = Readonly<{ id: number; name: string }>;

/** The spec's name for a shop ("Shop 1"): the only fallback when the shops table has no usable name. */
export function shopLabel(id: number): string {
  return `Shop ${id}`;
}

/** Configured name of shop `id`, or its label when the name is missing or blank. */
export function shopName(shops: readonly ShopRow[], id: number): string {
  const name = shops.find((shop) => shop.id === id)?.name.trim();
  return name ? name : shopLabel(id);
}

/** Always the 3 shops in id order; rows of other ids are ignored, missing or blank names get the label. */
export function normalizeShops(rows: readonly ShopRow[]): Shop[] {
  return SHOP_IDS.map((id) => ({ id, name: shopName(rows, id) }));
}
