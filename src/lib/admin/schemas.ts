import { z } from "zod";
import { PricePerKgSchema, PublishDraftsInputSchema, PublishItemSchema, PublishUnitItemSchema, UuidSchema } from "@/lib/contracts";

/** Admin-local action inputs (cross-module ones live in src/lib/contracts.ts). */

export const UndoUnloadingInputSchema = z.object({ unloading_event_id: UuidSchema });
export type UndoUnloadingInput = z.infer<typeof UndoUnloadingInputSchema>;

export const TransferDecisionInputSchema = z.object({ transfer_id: UuidSchema });
export type TransferDecisionInput = z.infer<typeof TransferDecisionInputSchema>;

/** PublishDraftsInputSchema + each invoice line at most once (the RPC locks lines by id). */
export const PublishDraftsActionSchema = PublishDraftsInputSchema.extend({
  // A line is priced per kilo or per unit: PublishItemSchema and PublishUnitItemSchema each with its own key.
  items: z
    .array(z.union([PublishItemSchema.extend({ price_was: PricePerKgSchema.nullable().optional() }), PublishUnitItemSchema]))
    .min(1)
    .max(500),
}).superRefine((v, ctx) => {
  const seen = new Set<string>();
  v.items.forEach((item, i) => {
    if (seen.has(item.invoice_line_id)) {
      ctx.addIssue({ code: "custom", path: ["items", i, "invoice_line_id"], message: "Línea repetida." });
    }
    seen.add(item.invoice_line_id);
  });
});
