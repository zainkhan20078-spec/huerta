import type { Session } from "@/lib/auth/session-token";
import type { Product, ShopId } from "@/lib/contracts";
import type { CatalogState } from "@/lib/pos/catalog";
import type { PosInventoryResponse } from "@/lib/pos/schemas";
import { isOn, type FeatureOverride } from "./resolve";

/**
 * The switches and the till's data, both sides of the same rule.
 *
 * The server does not send a staff tablet what is switched off for its shop. The tablet may
 * still be in the middle of a ticket and apply the change only when the ticket is done, so
 * until then it keeps showing what it already had. The catalogue and the shop's own stock
 * are sent with the till off too: merma and the stock screen need them.
 */

/** Server side. The owner's session sees everything. */
export function withholdFromTill<T extends PosInventoryResponse>(data: T, session: Session, overrides: readonly FeatureOverride[]): T {
  if (session.role !== "staff") return data;
  const shop = session.shopId;
  let out = data;
  if (!isOn(overrides, "other_shop_stock", shop)) out = { ...out, inventory: out.inventory.filter((row) => row.shop_id === shop) };
  if (!isOn(overrides, "transfers", shop)) out = { ...out, transfers: [] };
  return out;
}

/** Client side: `next` is the snapshot just received, `current` what the till shows. */
export function keepWithheld(current: CatalogState, next: CatalogState, overrides: readonly FeatureOverride[], shopId: ShopId): CatalogState {
  let out = next;
  if (!isOn(overrides, "other_shop_stock", shopId)) {
    // What the server no longer sends stays as it was; what it does send is as it says now.
    const withheld = Object.fromEntries(Object.entries(current.notCurrent).filter(([key]) => !(key in next.inventory) && !(key in next.units)));
    out = { ...out, inventory: { ...current.inventory, ...next.inventory }, units: { ...current.units, ...next.units }, notCurrent: { ...withheld, ...next.notCurrent } };
  }
  if (!isOn(overrides, "transfers", shopId)) out = { ...out, transfers: current.transfers };
  return out;
}

/** With "Ofertas" off no product looks on offer, and nothing is charged as one; the stored flags are untouched. */
export function withoutOffers(products: readonly Product[]): Product[] {
  return products.map((p) => (p.is_promo || p.offer_units != null ? { ...p, is_promo: false, offer_units: null, offer_price: null } : p));
}

/**
 * The catalogue a till works with. With "Envasados por unidades" off it holds no goods sold by unit, so no screen of it has a
 * word about them.
 */
export function tillProducts(products: readonly Product[], packaged: boolean, offers: boolean): readonly Product[] {
  const sold = packaged ? products : products.filter((p) => p.sold_by !== "unit" && p.category_bracket !== "Envasados");
  return offers ? sold : withoutOffers(sold);
}
