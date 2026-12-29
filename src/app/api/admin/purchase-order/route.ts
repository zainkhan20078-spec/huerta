import { requireOwner } from "@/lib/auth/session";
import { requireFeature } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import { byOurClock, OrderRequestSchema, OrderResponseSchema } from "@/lib/purchase/order-api";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/admin/purchase-order — the owner's order of a market day (rpc save_purchase_order).
 * Body { day, sent_at, lines?: [{product_id, crates | null, calculated?, written_at}], budget?, budget_at? }
 * -> the whole order as stored. What was written last stands, whatever arrives last.
 */
export const POST = route("admin/purchase-order", async (request) => {
  await requireOwner();
  const input = await parseBody(request, OrderRequestSchema, "Pedido no válido");
  if (input.lines !== undefined) await requireFeature("buy_order");
  if (input.budget !== undefined) await requireFeature("buy_budget");
  const order = await callRpc(getServiceClient(), "save_purchase_order", { p_market_day: input.day, p_changes: byOurClock(input, new Date()) }, OrderResponseSchema);
  return jsonOk(order);
});
