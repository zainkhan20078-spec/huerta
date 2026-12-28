import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PosTerminal } from "@/components/pos/PosTerminal";
import { rankPopular } from "@/components/pos/sale-tabs";
import { requireShopPage } from "@/lib/auth/page-auth";
import type { Session } from "@/lib/auth/session";
import { ShopIdSchema, type ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import { inventoryFromRows } from "@/lib/pos/catalog";
import { loadPosInventory } from "@/lib/pos/queries";
import type { PosInventoryResponse } from "@/lib/pos/schemas";
import { isPublicDemoForDisplay } from "@/lib/public-demo/state";
import { displayShopName } from "@/components/pos/shop-display-name";
import { normalizeShops, type Shop } from "@/lib/shops";
import { loadShops, loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";
import { loadSoldLines } from "./popular";

type Params = Promise<{ shopId: string }>;

/** Only the canonical "/pos/1".."/pos/3" (no "01", "1.0", " 1"). */
function parseShopId(raw: string): ShopId | null {
  if (!/^\d$/.test(raw)) return null;
  const r = ShopIdSchema.safeParse(raw);
  return r.success ? r.data : null;
}

const EMPTY_INVENTORY: PosInventoryResponse = { products: [], inventory: [], max_ledger_id: 0, transfers: [] };

type InitialData = { initial: PosInventoryResponse; shops: Shop[]; popular: string[]; failed: boolean };

async function loadInitialData(session: Session, shopId: ShopId): Promise<InitialData> {
  try {
    const db = getServiceClient();
    const now = new Date();
    const [initial, shops, sold] = await Promise.all([
      loadPosInventory(db, session, now),
      loadShops(db),
      // Only an ordering: without it the till opens on what the shop has most of.
      loadSoldLines(db, shopId, now).catch((err) => {
        log.warn("pos.page.popular_unavailable", { shop_id: shopId }, err);
        return [];
      }),
    ]);
    const inventory = inventoryFromRows(initial.inventory);
    return { initial, shops, popular: rankPopular(sold, initial.products, inventory, shopId), failed: false };
  } catch (err) {
    // Render the till anyway: it shows "No se pudo cargar el catálogo", its reconciliation
    // keeps retrying every few seconds, and sales are queued on the device meanwhile.
    log.error("pos.page.initial_load_failed", { shop_id: shopId }, err);
    return { initial: EMPTY_INVENTORY, shops: normalizeShops([]), popular: [], failed: true };
  }
}

/** Tab title "Caja <configured shop name>"; "Caja Tienda 1" if the names cannot be read. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const id = parseShopId((await params).shopId);
  if (id === null) return { title: "Caja" };
  const shops = await loadShopsOrLabels(getServiceClient(), "pos.title");
  return { title: `Caja ${displayShopName(shops, id)}` };
}

export default async function PosPage({ params }: { params: Params }) {
  const shopId = parseShopId((await params).shopId);
  // src/proxy.ts already answers these with a real 404; here loading.tsx has started streaming (200).
  if (shopId === null) notFound();

  const session = await requireShopPage(shopId);
  const { initial, shops, popular, failed } = await loadInitialData(session, shopId);

  const demo = await isPublicDemoForDisplay();

  return <PosTerminal shopId={shopId} shops={shops} initial={initial} popular={popular} initialLoadFailed={failed} demo={demo} />;
}
