import { assertShopAccess, requireSession } from "@/lib/auth/session";
import { requireFeature } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import { DEMO_SPOILAGE_NOTE } from "@/lib/public-demo/config";
import { assertDemoSpoilage } from "@/lib/public-demo/limits";
import { SpoilageRequestSchema, SpoilageResponseSchema } from "@/lib/pos/schemas";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/pos/spoilage — merma: produce thrown away, trimmed or dried out.
 * Body { event_id, shop_id, product_id, grams, note? } -> rpc record_spoilage
 * -> { ledger_id, duplicate, remaining_grams } (201; 200 with duplicate:true on
 * a replay of the same event_id). Staff only for their own shop; owner any shop.
 */
export const POST = route("pos/spoilage", async (request) => {
  const session = await requireSession();
  const input = await parseBody(request, SpoilageRequestSchema, "Merma no válida");
  assertShopAccess(session, input.shop_id);
  await requireFeature("waste", input.shop_id);
  const demo = await assertDemoSpoilage(input.grams);
  const result = await callRpc(
    getServiceClient(),
    "record_spoilage",
    {
      p_event_id: input.event_id,
      p_shop_id: input.shop_id,
      p_product_id: input.product_id,
      p_grams: input.grams,
      // No free text from anonymous visitors: the demo signs the entry instead.
      ...(demo ? { p_note: DEMO_SPOILAGE_NOTE } : input.note ? { p_note: input.note } : {}),
    },
    SpoilageResponseSchema,
  );
  return jsonOk(result, { status: result.duplicate ? 200 : 201 });
});
