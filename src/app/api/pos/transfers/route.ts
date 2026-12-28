import { assertShopAccess, requireSession } from "@/lib/auth/session";
import { TransferRequestInputSchema, TransferRequestResponseSchema } from "@/lib/contracts";
import { requireFeature } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import { notificationSummary, notifyTransferRequest, type NotificationSummary } from "@/lib/notifications/transfer";
import { RequestTransferRpcResultSchema } from "@/lib/pos/schemas";
import { DEMO_NOTIFICATION_CODE, demoRequestedBy } from "@/lib/public-demo/config";
import { assertDemoTransfer } from "@/lib/public-demo/limits";
import { shopLabel } from "@/lib/shops";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/** For a double-tap replay the original request was already notified (or not): report that, do not notify again. */
function previousNotification(notifiedAt: string | null | undefined, channel: string | null | undefined): NotificationSummary {
  const ch = channel === "telegram" || channel === "whatsapp" ? channel : "none";
  return { delivered: Boolean(notifiedAt), channel: ch };
}

/**
 * POST /api/pos/transfers — a till asks the owner for crates from another shop.
 * Staff may only request INTO their own shop. Inserts a pending stock_transfers
 * row (rpc request_stock_transfer) and alerts the owner (Telegram / WhatsApp);
 * a failed alert is reported in `notification`, never as a failed request.
 */
export const POST = route("pos/transfers", async (request) => {
  const session = await requireSession();
  const input = await parseBody(request, TransferRequestInputSchema, "Solicitud de traspaso no válida");
  assertShopAccess(session, input.to_shop_id);
  await requireFeature("transfers", input.to_shop_id);
  const demo = await assertDemoTransfer(input.crates_requested, input.to_shop_id);
  const rpc = await callRpc(
    getServiceClient(),
    "request_stock_transfer",
    {
      p_from_shop_id: input.from_shop_id,
      p_to_shop_id: input.to_shop_id,
      p_product_id: input.product_id,
      p_crates_requested: input.crates_requested,
      p_requested_by: demo ? demoRequestedBy(`Caja ${shopLabel(input.to_shop_id)}`) : `Caja ${shopLabel(input.to_shop_id)}`,
    },
    RequestTransferRpcResultSchema,
  );
  const notification: NotificationSummary = demo
    ? { delivered: false, channel: "none", error: DEMO_NOTIFICATION_CODE }
    : rpc.duplicate
      ? previousNotification(rpc.transfer.notified_at, rpc.transfer.notification_channel)
      : notificationSummary(await notifyTransferRequest(rpc.transfer.id));

  const body = TransferRequestResponseSchema.parse({ transfer: rpc.transfer, duplicate: rpc.duplicate, notification });
  return jsonOk(body, { status: rpc.duplicate ? 200 : 201 });
});
