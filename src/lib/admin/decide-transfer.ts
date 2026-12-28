import "server-only";
import { log } from "@/lib/log";
import { DbError } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { TransferResolutionSchema, type TransferResolution } from "./rpc-results";

export type TransferDecision = "approve" | "reject";

/**
 * Approves or rejects a transfer, for the owner's screen and for the bot.
 *
 * No answer is not a refusal: the database may finish after the app has stopped waiting, or its
 * answer may get lost, and the crates have moved all the same. A transfer is decided only once,
 * however often it is asked, so it is asked once more, and the second answer says what became of it.
 */
export async function decideTransfer(db: ServiceClient, decision: TransferDecision, transferId: string, reason: string | null = null): Promise<TransferResolution> {
  const ask = () =>
    decision === "approve"
      ? callRpc(db, "approve_stock_transfer", { transfer_id: transferId }, TransferResolutionSchema)
      : callRpc(db, "reject_stock_transfer", reason === null ? { transfer_id: transferId } : { transfer_id: transferId, p_reason: reason }, TransferResolutionSchema);
  try {
    return await ask();
  } catch (err) {
    // A busy public demo has not even begun with it.
    if (!(err instanceof DbError) || err.code === "DEMO_BUSY") throw err;
    log.warn("transfer.asked_again", { decision }, err);
    // "Already" would be the first try's own doing.
    return { ...(await ask()), already_resolved: false };
  }
}
