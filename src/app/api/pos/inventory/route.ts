import { z } from "zod";
import { assertShopAccess, requireOwner, requireSession } from "@/lib/auth/session";
import { ShopIdSchema } from "@/lib/contracts";
import { jsonOk, route } from "@/lib/http";
import { loadPosInventory, loadTillPoll } from "@/lib/pos/queries";
import { PosInventoryResponseSchema } from "@/lib/pos/schemas";
import { TillPollResponseSchema } from "@/lib/pos/till-poll";
import { getServiceClient } from "@/lib/supabase/server";

/** ?v=2&shop=N, and &day=YYYY-MM-DD for the owner. Anything else is a page opened before the update. */
const TillQuerySchema = z.object({ v: z.literal("2"), shop: ShopIdSchema, day: z.iso.date().optional() });

/**
 * GET /api/pos/inventory — polling fallback / reconciliation snapshot for the tills:
 * active products, per-shop stock with the ledger watermark (one MVCC snapshot via
 * rpc inventory_snapshot) and the transfers visible to this session. Any session may
 * read it (no body; the visible transfers are filtered by the session itself).
 *
 * With ?v=2&shop=N it also brings that shop's closing, the server's time and the goods
 * sold by unit: only for a session that may work in that shop. With &day the closing is that day's: only for the owner.
 */
export const GET = route("pos/inventory", async (request) => {
  const session = await requireSession();
  const query = TillQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return jsonOk(PosInventoryResponseSchema.parse(await loadPosInventory(getServiceClient(), session, new Date())));
  assertShopAccess(session, query.data.shop);
  if (query.data.day !== undefined) await requireOwner();
  return jsonOk(TillPollResponseSchema.parse(await loadTillPoll(getServiceClient(), session, query.data.shop, new Date(), query.data.day)));
});
