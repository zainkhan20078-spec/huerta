"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/actions";
import { ShopIdSchema, UuidSchema, type ActionResult } from "@/lib/contracts";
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

const IdSchema = z.object({ id: UuidSchema });
const CountsSchema = z.object({ ids: z.array(UuidSchema).min(1).max(500) });

/** What the owner takes back. It needs no switch: a record of the past can be put right with its feature off. */
async function takeBack(name: string, rpc: "void_spoilage" | "void_scale_booking" | "void_cash_count" | "void_stock_counts", args: () => Record<string, unknown>): Promise<ActionResult<null>> {
  return action(name, "owner", async () => {
    await callRpc(getServiceClient(), rpc, args() as never, z.unknown());
    refresh();
    return null;
  });
}

export async function voidWaste(input: z.input<typeof IdSchema>): Promise<ActionResult<null>> {
  return takeBack("admin/voidWaste", "void_spoilage", () => ({ p_event_id: parseInput(IdSchema, input).id }));
}

/** The total of a shop's scales: typed on the wrong day, or for the wrong shop. */
export async function voidScaleTotal(input: z.input<typeof IdSchema>): Promise<ActionResult<null>> {
  return takeBack("admin/voidScaleTotal", "void_scale_booking", () => ({ p_booking_id: parseInput(IdSchema, input).id }));
}

export async function voidCashCount(input: z.input<typeof IdSchema>): Promise<ActionResult<null>> {
  return takeBack("admin/voidCashCount", "void_cash_count", () => ({ p_count_id: parseInput(IdSchema, input).id }));
}

const TabletAnswerSchema = z.object({ count_id: UuidSchema, answer: z.enum(["unused", "used", "retired"]) });

/** Owner: whether the tablet that did not answer was used after its last word, or is not used any more. Needs no switch, as above. */
export async function answerSilentTablet(input: z.input<typeof TabletAnswerSchema>): Promise<ActionResult<null>> {
  return action("admin/answerSilentTablet", "owner", async () => {
    const v = parseInput(TabletAnswerSchema, input);
    await callRpc(getServiceClient(), "answer_silent_tablet", { p_count_id: v.count_id, p_answer: v.answer }, z.unknown());
    refresh();
    return null;
  });
}

export async function voidCounts(input: z.input<typeof CountsSchema>): Promise<ActionResult<null>> {
  return takeBack("admin/voidCounts", "void_stock_counts", () => ({ p_count_ids: parseInput(CountsSchema, input).ids }));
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
