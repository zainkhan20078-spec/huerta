import { z } from "zod";
import { PurchaseOrderChangesSchema, PurchaseOrderSchema } from "@/lib/buying";

/**
 * POST /api/admin/purchase-order: what a phone or a laptop sends. A route and not a server action, so that a
 * change survives no signal, an ended session and a new version of the app while the tab is open. Only absolute
 * figures are sent: a repeat changes nothing.
 *
 * The times are ours and not the phone's: each figure is stamped when it is written, with the phone's clock put
 * right by what our server last told it (serverOffset). So neither how long a request was on its way nor a clock
 * changed before it left moves a figure. A time ahead of ours is taken as now (the database sees to that).
 */

export const ORDER_URL = "/api/admin/purchase-order";

export const OrderRequestSchema = z.object({ day: z.iso.date(), ...PurchaseOrderChangesSchema.shape });
export type OrderRequest = z.infer<typeof OrderRequestSchema>;

/** What was not saved because its switch is off: the crates ("Tu pedido") or the budget. */
export type DroppedPart = "lines" | "budget";
export const OrderResponseSchema = PurchaseOrderSchema.extend({ dropped: z.array(z.enum(["lines", "budget"])).optional() });
/** GET: our time, for a device to put its own right. */
export const OrderClockSchema = z.object({ now: z.iso.datetime({ offset: true }) });

/** What to add to this device's clock to get ours, from an answer asked for at `sent` and received at `received` (its times). */
export function serverOffset(serverNow: string, sent: number, received: number): number {
  return Math.round(Date.parse(serverNow) - (sent + received) / 2);
}
