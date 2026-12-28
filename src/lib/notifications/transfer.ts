import "server-only";
import { z } from "zod";
import { resolveOwnerChannel, sendOwnerMessage, type OwnerChannel } from "@/lib/bot";
import { actionData } from "@/lib/bot/commands";
import { transferButtons, transferRequestSummary, transferRequestText, type TransferRequestView } from "@/lib/bot/messages";
import type { TransferRequestResponse } from "@/lib/contracts";
import { ConfigError } from "@/lib/env";
import { featureOn } from "@/lib/features/server";
import { log } from "@/lib/log";
import { crateGramsOrNull } from "@/lib/crates";
import { gramsToCrates } from "@/lib/money";
import { shopName } from "@/lib/shops";
import { DbError, readRows } from "@/lib/supabase/read";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { DbId, DbInt } from "@/lib/supabase/values";

/**
 * Cross-module contract (ARCHITECTURE.md §4), called by POS after inserting a
 * pending transfer and by POST /api/notifications/transfer-request (re-send / n8n).
 */

export type DeliveredChannel = "telegram" | "whatsapp";

/** Why the owner was not notified (callers switch on it exhaustively). */
export type NotifyFailureReason = "switched_off" | "not_configured" | "not_found" | "not_pending" | "load_failed" | "internal";

export type NotifyResult =
  | { delivered: true; channel: DeliveredChannel }
  | { delivered: false; reason: NotifyFailureReason }
  /** The messaging provider refused or failed (code: TELEGRAM_* / TWILIO_* / SEND_FAILED). */
  | { delivered: false; reason: "provider"; provider: DeliveredChannel; code: string };

/** The notification as the API reports it (TransferRequestResponse.notification). */
export type NotificationSummary = TransferRequestResponse["notification"];

const REASON_CODES: Record<NotifyFailureReason, string> = {
  switched_off: "FEATURE_OFF",
  not_configured: "NOT_CONFIGURED",
  not_found: "TRANSFER_NOT_FOUND",
  not_pending: "TRANSFER_NOT_PENDING",
  load_failed: "LOAD_FAILED",
  internal: "INTERNAL_ERROR",
};

/** Wire form { delivered, channel, error? } of a NotifyResult. */
export function notificationSummary(result: NotifyResult): NotificationSummary {
  if (result.delivered) return { delivered: true, channel: result.channel };
  if (result.reason === "provider") return { delivered: false, channel: result.provider, error: result.code };
  return { delivered: false, channel: "none", error: REASON_CODES[result.reason] };
}

const TransferRowSchema = z
  .object({
    id: DbId,
    from_shop_id: DbInt,
    to_shop_id: DbInt,
    product_id: DbId,
    crates_requested: DbInt,
    grams_amount: DbInt,
    status: z.enum(["pending", "approved", "rejected"]),
    requested_by: z.string().nullable(),
  })
  .nullable();
const ProductRowSchema = z.object({ name: z.string(), default_crate_weight_grams: DbInt });
const StockRowSchema = z.object({ remaining_grams: DbInt.nullable() }).nullable();

const NotificationUpdateSchema = z.object({
  notified_at: z.iso.datetime({ offset: true }),
  notification_channel: z.enum(["telegram", "whatsapp"]),
  notification_message_ref: z.string().min(1).max(200).nullable(),
});

type LoadResult = { ok: true; view: TransferRequestView } | { ok: false; reason: "not_found" | "not_pending" };

/** Source stock is context only: a failed read is logged and shown as unknown. */
async function loadSourceStockGrams(client: ServiceClient, shopId: number, productId: string): Promise<number | null> {
  try {
    const query = client.from("v_shop_live_inventory").select("remaining_grams").eq("shop_id", shopId).eq("product_id", productId).maybeSingle();
    // No view row: nothing ever moved for this product in that shop.
    return readRows("v_shop_live_inventory", StockRowSchema, await query)?.remaining_grams ?? 0;
  } catch (err) {
    log.warn("notifications.transfer.stock_unavailable", { shop_id: shopId }, err);
    return null;
  }
}

/** Loads everything the request message shows. Throws DbError when the transfer or product cannot be read. */
export async function loadTransferRequestView(client: ServiceClient, transferId: string): Promise<LoadResult> {
  const transferQuery = client
    .from("stock_transfers")
    .select("id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, status, requested_by")
    .eq("id", transferId)
    .maybeSingle();
  const t = readRows("stock_transfers", TransferRowSchema, await transferQuery);
  if (t === null) return { ok: false, reason: "not_found" };
  if (t.status !== "pending") return { ok: false, reason: "not_pending" };

  const [productRes, shops, stockGrams] = await Promise.all([
    client.from("products").select("name, default_crate_weight_grams").eq("id", t.product_id).maybeSingle(),
    loadShopsOrLabels(client, "notifications"),
    loadSourceStockGrams(client, t.from_shop_id, t.product_id),
  ]);
  const product = readRows("products", ProductRowSchema, productRes);
  const crate = crateGramsOrNull(product.default_crate_weight_grams);

  return {
    ok: true,
    view: {
      transferId: t.id,
      toShopName: shopName(shops, t.to_shop_id),
      fromShopName: shopName(shops, t.from_shop_id),
      productName: product.name,
      crates: t.crates_requested,
      grams: t.grams_amount,
      sourceStockGrams: stockGrams,
      sourceStockCrates: stockGrams === null || crate === null ? null : gramsToCrates(Math.max(0, stockGrams), crate),
      requestedBy: t.requested_by,
    },
  };
}

export interface NotifyDeps {
  getClient: () => ServiceClient;
  resolveChannel: () => OwnerChannel | null;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** The "Avisos" switch; absent = on. */
  alertsOn?: () => Promise<boolean>;
}

/** Same as notifyTransferRequest with injectable dependencies (tests). Never throws. */
export async function notifyTransferRequestWith(transferId: string, deps: NotifyDeps): Promise<NotifyResult> {
  const id = DbId.safeParse(transferId);
  if (!id.success) return { delivered: false, reason: "not_found" };
  const transferIdNorm = id.data.toLowerCase();
  try {
    if (deps.alertsOn && !(await deps.alertsOn())) return { delivered: false, reason: "switched_off" };
    const channel = deps.resolveChannel();
    if (!channel) return { delivered: false, reason: "not_configured" };
    const client = deps.getClient();
    const loaded = await loadTransferRequestView(client, transferIdNorm);
    if (!loaded.ok) return { delivered: false, reason: loaded.reason };
    const view = loaded.view;

    const labels = transferButtons(channel.locale);
    const sent = await sendOwnerMessage(
      {
        text: (style, locale) => transferRequestText(locale, style, view),
        buttons: [
          { text: labels.approve, data: actionData("approve", transferIdNorm) },
          { text: labels.reject, data: actionData("reject", transferIdNorm) },
        ],
        transfer: { id: transferIdNorm, summary: transferRequestSummary(channel.locale, view) },
      },
      { channel, fetchImpl: deps.fetchImpl },
    );
    if (sent.channel === "none") return { delivered: false, reason: "not_configured" };
    if (!sent.delivered) return { delivered: false, reason: "provider", provider: sent.channel, code: sent.error ?? "SEND_FAILED" };

    await recordNotification(client, transferIdNorm, sent.channel, sent.messageRef, (deps.now ?? (() => new Date()))());
    return { delivered: true, channel: sent.channel };
  } catch (err) {
    if (err instanceof ConfigError) return { delivered: false, reason: "not_configured" };
    const reason = err instanceof DbError ? "load_failed" : "internal";
    log.error("notifications.transfer.failed", { transfer_id: transferIdNorm, reason }, err);
    return { delivered: false, reason };
  }
}

/** Bookkeeping only: the owner already has the message, so a failure is logged, not returned. */
async function recordNotification(client: ServiceClient, transferId: string, channel: DeliveredChannel, messageRef: string | null, now: Date): Promise<void> {
  const update = NotificationUpdateSchema.parse({ notified_at: now.toISOString(), notification_channel: channel, notification_message_ref: messageRef });
  const { error } = await client.from("stock_transfers").update(update).eq("id", transferId);
  if (error) log.warn("notifications.transfer.bookkeeping_failed", { transfer_id: transferId }, error);
}

/** Sends the interactive approve/reject message for a pending transfer. Never throws. */
export async function notifyTransferRequest(transferId: string): Promise<NotifyResult> {
  return notifyTransferRequestWith(transferId, { getClient: getServiceClient, resolveChannel: resolveOwnerChannel, alertsOn: () => featureOn("owner_messages") });
}
