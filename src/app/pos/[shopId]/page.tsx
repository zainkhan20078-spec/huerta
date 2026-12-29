import type { Metadata } from "next";
import { z } from "zod";
import { notFound } from "next/navigation";
import { CopyMark } from "@/components/offline/CopyMark";
import { PosTerminal } from "@/components/pos/PosTerminal";
import { rankPopular } from "@/components/pos/sale-tabs";
import type { ClosingStart } from "@/components/pos/closing/ClosingShell";
import { requireShopPage } from "@/lib/auth/page-auth";
import type { Session } from "@/lib/auth/session";
import { ShopIdSchema, type ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import { isOn } from "@/lib/features/resolve";
import { tillProducts } from "@/lib/features/till";
import { inventoryFromRows } from "@/lib/pos/catalog";
import { loadTillPoll } from "@/lib/pos/queries";
import type { TillPoll } from "@/lib/pos/till-poll";
import { isPublicDemo } from "@/lib/public-demo/config";
import { displayShopName } from "@/components/pos/shop-display-name";
import { STEP_SLUGS } from "@/lib/closing/words";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { normalizeShops, type Shop } from "@/lib/shops";
import { loadShops, loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";
import { addDays, madridToday } from "@/lib/time";
import { loadSoldLines } from "./popular";

type Params = Promise<{ shopId: string }>;
type SearchParams = Promise<{ cerrar?: string | string[]; paso?: string | string[] }>;

/** How far back the owner may put an evening right (rpc closing_info). */
const CLOSING_DAYS_BACK = 30;

/**
 * ?cerrar opens the till on "Cerrar tienda", &paso=ventas on one step. With a day, ?cerrar=2026-12-28, it is the
 * owner looking at that evening from Cierre: any of the last 30, and back there afterwards. The tablet's own staff
 * always close the evening it is.
 */
function closingFrom(session: Session, { cerrar, paso }: Awaited<SearchParams>, today: string): { closing?: ClosingStart; day?: string } {
  if (typeof cerrar !== "string") return {};
  const part = typeof paso === "string" && Object.hasOwn(STEP_SLUGS, paso) ? STEP_SLUGS[paso] : null;
  const day = z.iso.date().safeParse(cerrar);
  if (session.role !== "owner" || !day.success || day.data > today || day.data < addDays(today, -CLOSING_DAYS_BACK)) return { closing: { day: null, part } };
  return { closing: { day: day.data, part }, day: day.data };
}

/** Only the canonical "/pos/1".."/pos/3" (no "01", "1.0", " 1"). */
function parseShopId(raw: string): ShopId | null {
  if (!/^\d$/.test(raw)) return null;
  const r = ShopIdSchema.safeParse(raw);
  return r.success ? r.data : null;
}

const EMPTY_INVENTORY: TillPoll = { products: [], inventory: [], max_ledger_id: 0, transfers: [] };

type InitialData = { initial: TillPoll; shops: Shop[]; popular: string[]; failed: boolean };

async function loadInitialData(session: Session, shopId: ShopId, day: string | undefined): Promise<InitialData> {
  try {
    const db = getServiceClient();
    const now = new Date();
    const [poll, shops, sold] = await Promise.all([
      loadTillPoll(db, session, shopId, now, day),
      loadShops(db),
      // Only an ordering: without it the till opens on what the shop has most of.
      loadSoldLines(db, shopId, now).catch((err) => {
        log.warn("pos.page.popular_unavailable", { shop_id: shopId }, err);
        return [];
      }),
    ]);
    // "Más vendidos" holds only what this till shows.
    const shown = tillProducts(poll.products, isOn(poll.features ?? [], "packaged_goods", shopId), true);
    return { initial: poll, shops, popular: rankPopular(sold, shown, inventoryFromRows(poll.inventory), shopId), failed: false };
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

export default async function PosPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const shopId = parseShopId((await params).shopId);
  // src/proxy.ts already answers these with a real 404; here loading.tsx has started streaming (200).
  if (shopId === null) notFound();

  const session = await requireShopPage(shopId);
  const { closing, day } = closingFrom(session, await searchParams, madridToday());
  const { initial, shops, popular, failed } = await loadInitialData(session, shopId, day);

  return (
    <>
      <PosTerminal
        shopId={shopId}
        shops={shops}
        initial={initial}
        popular={popular}
        initialLoadFailed={failed}
        demo={isPublicDemo()}
        role={session.role}
        ownerSession={session.role === "owner" ? session.sid : undefined}
        closing={closing}
        backTo={day === undefined ? undefined : `${DAY_CLOSE_PATH}?dia=${day}`}
      />
      {/* A till without its products is not worth keeping. */}
      {!failed && (
        <CopyMark
          mark={
            isOn(initial.features ?? [], "offline_pages")
              ? { kind: "till", who: session.role === "owner" ? "owner" : `staff-${session.shopId}`, label: `Caja ${displayShopName(shops, shopId)}`, at: Date.parse(initial.server_time ?? new Date().toISOString()), sessionEnds: session.exp * 1000 }
              : "off"
          }
        />
      )}
    </>
  );
}
