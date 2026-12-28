"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/actions";
import { ShopIdSchema, type ActionResult } from "@/lib/contracts";
import { parseInput } from "@/lib/errors";
import { requireFeature } from "@/lib/features/server";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/** What puts a shop's unknown stock right, from the day close. */

const NotOpenedSchema = z.object({ shop_id: ShopIdSchema, day: z.iso.date(), did_not_open: z.boolean() });
const RestartSchema = z.object({ shop_id: ShopIdSchema });

export type NotOpenedInput = z.input<typeof NotOpenedSchema>;

function refresh(): void {
  revalidatePath("/admin");
  revalidatePath("/admin/cierre");
  revalidatePath("/admin/compra");
}

/** Owner: "ese día no abrió" (or, with did_not_open false, "sí abrió"). */
export async function markShopNotOpened(input: NotOpenedInput): Promise<ActionResult<null>> {
  return action("admin/markShopNotOpened", "owner", async () => {
    const v = parseInput(NotOpenedSchema, input);
    await requireFeature("day_close");
    await callRpc(getServiceClient(), "mark_shop_not_opened", { p_shop_id: v.shop_id, p_day: v.day, p_did_not_open: v.did_not_open }, z.unknown());
    refresh();
    return null;
  });
}

/** Owner: "empezar el stock de cero": the shop's recorded stock counts as nothing from today. */
export async function restartShopStock(input: z.input<typeof RestartSchema>): Promise<ActionResult<null>> {
  return action("admin/restartShopStock", "owner", async () => {
    const { shop_id } = parseInput(RestartSchema, input);
    await requireFeature("day_close");
    await callRpc(getServiceClient(), "restart_shop_stock", { p_shop_id: shop_id }, z.unknown());
    refresh();
    return null;
  });
}
