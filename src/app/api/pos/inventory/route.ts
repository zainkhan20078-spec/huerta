import { requireSession } from "@/lib/auth/session";
import { jsonOk, route } from "@/lib/http";
import { loadPosInventory } from "@/lib/pos/queries";
import { PosInventoryResponseSchema } from "@/lib/pos/schemas";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * GET /api/pos/inventory — polling fallback / reconciliation snapshot for the tills:
 * active products, per-shop stock with the ledger watermark (one MVCC snapshot via
 * rpc inventory_snapshot) and the transfers visible to this session. Any session may
 * read it (no body; the visible transfers are filtered by the session itself).
 */
export const GET = route("pos/inventory", async () => {
  const session = await requireSession();
  const data = await loadPosInventory(getServiceClient(), session, new Date());
  return jsonOk(PosInventoryResponseSchema.parse(data));
});
