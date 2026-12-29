import { requireOwner } from "@/lib/auth/session";
import { PurchaseOrderSchema } from "@/lib/buying";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import { OrderRequestSchema, type DroppedPart } from "@/lib/purchase/order-api";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/admin/purchase-order — the owner's order of a market day (rpc save_purchase_order).
 * Body { day, lines?: [{product_id, crates | null, calculated?, written_at}], budget?, budget_at? }
 * -> the whole order as stored. What was written last stands, whatever arrives last. The crates and the budget are
 * saved apart (DECISIONS 95): the part whose switch is off is left out and named in `dropped`, so that the device
 * lets go of it instead of sending it, and being refused, for ever.
 */
export const POST = route("admin/purchase-order", async (request) => {
  await requireOwner();
  const { day, ...changes } = await parseBody(request, OrderRequestSchema, "Pedido no válido");
  const switches = await loadFeatureOverrides();
  const dropped: DroppedPart[] = [];
  if (changes.lines !== undefined && !isOn(switches, "buy_order")) {
    delete changes.lines;
    dropped.push("lines");
  }
  if (changes.budget !== undefined && !isOn(switches, "buy_budget")) {
    delete changes.budget;
    delete changes.budget_at;
    dropped.push("budget");
  }
  const order = await callRpc(getServiceClient(), "save_purchase_order", { p_market_day: day, p_changes: changes }, PurchaseOrderSchema);
  return jsonOk(dropped.length > 0 ? { ...order, dropped } : order);
});

/** Our time: the times of an order's figures are ours, not the phone's. */
export const GET = route("admin/purchase-order/clock", async () => {
  await requireOwner();
  return jsonOk({ now: new Date().toISOString() });
});
