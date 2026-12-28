import { z } from "zod";
import { isInternalCaller } from "@/lib/auth/guards";
import { assertShopAccess, requireSession, type Session } from "@/lib/auth/session";
import { ShopIdSchema, UuidSchema } from "@/lib/contracts";
import { AppError } from "@/lib/errors";
import { requireFeature } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import { notificationSummary, notifyTransferRequest, type NotifyResult } from "@/lib/notifications/transfer";
import { readRows } from "@/lib/supabase/read";
import { rpcAppError } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

export const maxDuration = 30;

const BodySchema = z.object({ transfer_id: UuidSchema });
const TransferShopSchema = z.object({ to_shop_id: ShopIdSchema }).nullable();

/** Staff may only (re-)notify transfers their own shop requested (to_shop = receiver). */
async function assertTransferAccess(session: Session, transferId: string): Promise<void> {
  if (session.role === "owner") return;
  const query = getServiceClient().from("stock_transfers").select("to_shop_id").eq("id", transferId).maybeSingle();
  const transfer = readRows("stock_transfers.to_shop", TransferShopSchema, await query);
  if (transfer === null) throw rpcAppError("TRANSFER_NOT_FOUND");
  assertShopAccess(session, transfer.to_shop_id);
}

/** 200 delivered or not configured, 502 provider failure (both with the summary body); errors otherwise. */
function respond(result: NotifyResult): Response {
  if (result.delivered) return jsonOk(notificationSummary(result));
  switch (result.reason) {
    case "not_configured":
    case "switched_off":
      return jsonOk(notificationSummary(result));
    case "provider":
      return jsonOk(notificationSummary(result), { status: 502 });
    case "not_found":
      throw rpcAppError("TRANSFER_NOT_FOUND");
    case "not_pending":
      throw new AppError(409, "TRANSFER_NOT_PENDING", "El traspaso ya está aprobado o rechazado.");
    case "load_failed":
    case "internal":
      throw new AppError(500, "NOTIFY_FAILED", "No se pudo preparar el aviso. Inténtalo de nuevo.");
    default: {
      const unreachable: never = result;
      throw new Error(`unhandled notify result ${JSON.stringify(unreachable)}`);
    }
  }
}

/**
 * POST /api/notifications/transfer-request — (re-)sends the owner's interactive
 * approve/reject message for a pending transfer (spec §S5.1). Callers: the POS session of
 * the requesting shop, the owner, or n8n with `Authorization: Bearer INTERNAL_API_SECRET`.
 * Answers { delivered, channel, error? }.
 */
export const POST = route("notifications/transfer-request", async (request) => {
  const session = isInternalCaller(request) ? null : await requireSession();
  const { transfer_id } = await parseBody(request, BodySchema, "Solicitud de aviso no válida");
  if (session) await assertTransferAccess(session, transfer_id);
  await requireFeature("owner_messages");
  await requireFeature("transfers");
  return respond(await notifyTransferRequest(transfer_id));
});
