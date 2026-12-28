"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/actions";
import { ShopIdSchema, type ActionResult } from "@/lib/contracts";
import { parseInput } from "@/lib/errors";
import { refuseDemoClosingDays } from "@/lib/public-demo/limits";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

const ClosingDaysInputSchema = z.object({
  shops: z
    .array(z.object({ shop_id: ShopIdSchema, weekdays: z.array(z.number().int().min(0).max(6)).max(6, "Una tienda tiene que abrir algún día.") }))
    .min(1)
    .max(3),
});

export type ClosingDaysInput = z.input<typeof ClosingDaysInputSchema>;

/** Owner: the weekdays each shop does not open (0 = Sunday .. 6); an empty list: it opens every day. */
export async function saveClosingDays(input: ClosingDaysInput): Promise<ActionResult<{ saved: number }>> {
  return action("admin/saveClosingDays", "owner", async () => {
    const { shops } = parseInput(ClosingDaysInputSchema, input);
    await refuseDemoClosingDays();
    const db = getServiceClient();
    for (const shop of shops) await callRpc(db, "set_shop_closed_weekdays", { p_shop_id: shop.shop_id, p_weekdays: shop.weekdays }, z.unknown());
    revalidatePath("/admin/compra");
    revalidatePath("/admin/cierre");
    return { saved: shops.length };
  });
}
