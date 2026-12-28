"use server";

import { revalidatePath } from "next/cache";
import { displayShopName } from "@/components/pos/shop-display-name";
import { action } from "@/lib/actions";
import { TransferResolutionSchema, type TransferResolution } from "@/lib/admin/rpc-results";
import { TransferDecisionInputSchema, type TransferDecisionInput } from "@/lib/admin/schemas";
import type { ActionResult, TransferStatus } from "@/lib/contracts";
import { parseInput } from "@/lib/errors";
import { requireFeature } from "@/lib/features/server";
import { limitDemoWrite } from "@/lib/public-demo/limits";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { loadShopsOrLabels } from "@/lib/supabase/shops";

/**
 * Dashboard actions: resolve pending inter-shop transfer requests (the same RPCs the
 * Telegram/WhatsApp buttons use, so a later bot tap is answered as already_resolved).
 */

export interface TransferDecisionResult {
  transfer_id: string;
  status: TransferStatus;
  already_resolved: boolean;
  message: string;
}

type Decision = "approve" | "reject";

function describe(r: TransferResolution, decision: Decision, shops: readonly Shop[]): string {
  const what = `${formatCount(r.crates_requested, CRATE_WORDS)} de ${r.product_name}`;
  if (decision === "approve") {
    return r.already_resolved
      ? `Ese traspaso ya estaba aprobado (${what}).`
      : `Traspaso aprobado: ${what} de ${displayShopName(shops, r.from_shop_id)} a ${displayShopName(shops, r.to_shop_id)}.`;
  }
  return r.already_resolved ? `Ese traspaso ya estaba rechazado (${what}).` : `Traspaso rechazado: ${what}.`;
}

async function decide(source: string, decision: Decision, input: TransferDecisionInput): Promise<ActionResult<TransferDecisionResult>> {
  return action(source, "owner", async () => {
    const { transfer_id } = parseInput(TransferDecisionInputSchema, input);
    await requireFeature("transfers");
    await limitDemoWrite();
    const db = getServiceClient();
    const r =
      decision === "approve"
        ? await callRpc(db, "approve_stock_transfer", { transfer_id }, TransferResolutionSchema)
        : await callRpc(db, "reject_stock_transfer", { transfer_id }, TransferResolutionSchema);
    // Only a fresh approval names the shops.
    const shops = decision === "approve" && !r.already_resolved ? await loadShopsOrLabels(db, source) : [];
    revalidatePath("/admin");
    return { transfer_id: r.transfer_id, status: r.status, already_resolved: r.already_resolved, message: describe(r, decision, shops) };
  });
}

export async function approveTransfer(input: TransferDecisionInput): Promise<ActionResult<TransferDecisionResult>> {
  return decide("admin/approveTransfer", "approve", input);
}

export async function rejectTransfer(input: TransferDecisionInput): Promise<ActionResult<TransferDecisionResult>> {
  return decide("admin/rejectTransfer", "reject", input);
}
