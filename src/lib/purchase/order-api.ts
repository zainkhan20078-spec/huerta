import { z } from "zod";
import { PurchaseOrderChangesSchema, PurchaseOrderSchema, type PurchaseOrderChanges } from "@/lib/buying";

/**
 * POST /api/admin/purchase-order: what a phone or a laptop sends, with the times of its own clock.
 * A route and not a server action, so that a change survives no signal, an ended session and a new
 * version of the app while the tab is open. Only absolute figures are sent: a repeat changes nothing.
 */

export const ORDER_URL = "/api/admin/purchase-order";

const Changes = PurchaseOrderChangesSchema.shape;

export const OrderRequestSchema = z.object({
  day: z.iso.date(),
  sent_at: z.iso.datetime({ offset: true }),
  budget: Changes.budget,
  budget_at: Changes.budget_at,
  lines: Changes.lines,
});
export type OrderRequest = z.infer<typeof OrderRequestSchema>;

export const OrderResponseSchema = PurchaseOrderSchema;

/** The phone's clock may be wrong: written = our now − (its now − its time of writing). */
export function byOurClock({ sent_at, budget, budget_at, lines }: OrderRequest, now: Date): PurchaseOrderChanges {
  const sent = Date.parse(sent_at);
  const ours = (written: string) => new Date(now.getTime() - Math.max(0, sent - Date.parse(written))).toISOString();
  return {
    ...(budget === undefined ? {} : { budget, budget_at: ours(budget_at ?? sent_at) }),
    ...(lines === undefined ? {} : { lines: lines.map((l) => ({ ...l, written_at: ours(l.written_at) })) }),
  };
}
