import { requireOwner } from "@/lib/auth/session";
import { requireFeature } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import { OrderRequestSchema, OrderResponseSchema } from "@/lib/purchase/order-api";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/admin/purchase-order — the owner's order of a market day (rpc save_purchase_order).
 * Body { day, lines?: [{product_id, crates | null, calculated?, written_at}], budget?, budget_at? }
 * -> the whole order as stored. What was written last stands, whatever arrives last.
 */
export const POST = route("admin/purchase-order", async (request) => {
  await requireOwner();
  const { day, ...changes } = await parseBody(request, OrderRequestSchema, "Pedido no válido");
  if (changes.lines !== undefined) await requireFeature("buy_order");
  if (changes.budget !== undefined) await requireFeature("buy_budget");
  const order = await callRpc(getServiceClient(), "save_purchase_order", { p_market_day: day, p_changes: changes }, OrderResponseSchema);
  return jsonOk(order);
});

/** Our time: the times of an order's figures are ours, not the phone's. */
export const GET = route("admin/purchase-order/clock", async () => {
  await requireOwner();
  return jsonOk({ now: new Date().toISOString() });
});
