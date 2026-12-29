"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/actions";
import { UsualOrderInputSchema } from "@/lib/buying";
import type { ActionResult } from "@/lib/contracts";
import { parseInput } from "@/lib/errors";
import { requireFeature } from "@/lib/features/server";
import { PURCHASE_PATH } from "@/lib/purchase/day";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/** The usual order of a product on a weekday, by hand; null: back to the average of the last 4 weeks. */
export async function setUsualOrder(input: { product_id: string; weekday: number; crates: number | null }): Promise<ActionResult<null>> {
  return action("admin/setUsualOrder", "owner", async () => {
    const v = parseInput(UsualOrderInputSchema, input, "Cambio no válido.");
    await requireFeature("buy_order");
    await callRpc(getServiceClient(), "set_usual_order", { p_product_id: v.product_id, p_weekday: v.weekday, p_crates: v.crates as number }, z.unknown());
    revalidatePath(PURCHASE_PATH);
    return null;
  });
}
