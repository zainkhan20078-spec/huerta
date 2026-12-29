import { z } from "zod";
import type { ShopId } from "@/lib/contracts";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import type { Waiting } from "./events";

/** Notes a tablet's last word: up to when it has sent everything, and the days of which it still has something.
 *  `isTill`: staff have the till open on it. Server only. */
export async function noteTillSeen(db: ServiceClient, shopId: ShopId, device: string, { as_of, days }: Waiting, isTill = false): Promise<void> {
  await callRpc(db, "till_seen", { p_shop_id: shopId, p_device_id: device, p_as_of: as_of, p_waiting: days, p_is_till: isTill }, z.unknown());
}
