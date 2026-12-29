import { z } from "zod";
import { ShopIdSchema, TRANSFER_STATUSES, UuidSchema } from "@/lib/contracts";
import { DbInt } from "@/lib/supabase/values";

/**
 * Zod schemas for the jsonb results of the RPCs the admin module calls
 * (ARCHITECTURE.md §3.5). Unknown extra keys are stripped.
 */

export const RecordUnloadingResultSchema = z.object({
  unloading_event_id: UuidSchema,
  invoice_line_id: UuidSchema,
  shop_id: ShopIdSchema,
  crates_bought: DbInt,
  crates_unloaded: DbInt,
  remaining_unallocated_crates: DbInt,
  posted_to_ledger: z.boolean(),
});
export type RecordUnloadingResult = z.infer<typeof RecordUnloadingResultSchema>;

export const DeleteUnloadingResultSchema = z.object({
  deleted: z.boolean(),
  invoice_line_id: UuidSchema,
  crates_unloaded: DbInt,
});

/**
 * The only reasons publish_invoice_lines skips a line. All but the first two leave it a draft: the case size and the rate
 * are never guessed, a price nobody saw is never replaced, and kilos never enter the stock of a product sold by unit.
 */
export const PUBLISH_SKIP_REASONS = ["NOT_FOUND", "ALREADY_PUBLISHED", "CASE_SIZE_MISSING", "IVA_MISSING", "PRICE_CHANGED", "UNIT_CHANGED"] as const;
export type PublishSkipReason = (typeof PUBLISH_SKIP_REASONS)[number];

/** Short Spanish phrase shown after the line name ("Naranja: ya estaba publicada"). */
export const PUBLISH_SKIP_MESSAGES: Record<PublishSkipReason, string> = {
  NOT_FOUND: "ya no existe",
  ALREADY_PUBLISHED: "ya estaba publicada",
  CASE_SIZE_MISSING: "falta cuántas unidades trae la caja",
  IVA_MISSING: "falta el IVA",
  PRICE_CHANGED: "el precio cambió mientras tanto",
  UNIT_CHANGED: "ahora se vende de otra forma, por peso o por unidades",
};

export const PublishResultSchema = z.object({
  published: z.array(
    z.object({
      invoice_line_id: UuidSchema,
      product_id: UuidSchema,
      ledger_rows: DbInt,
      grams_posted: DbInt,
    }),
  ),
  skipped: z.array(z.object({ invoice_line_id: UuidSchema, reason: z.enum(PUBLISH_SKIP_REASONS) })),
});
export type PublishResult = z.infer<typeof PublishResultSchema>;

export const ManualItemResultSchema = z.object({
  invoice_id: UuidSchema,
  invoice_line_id: UuidSchema,
  product_id: UuidSchema,
});

/**
 * approve_stock_transfer / reject_stock_transfer jsonb result. Shared by the dashboard
 * actions and the bot (src/lib/bot/transfer-store.ts): one RPC, one schema.
 */
export const TransferResolutionSchema = z.object({
  transfer_id: UuidSchema,
  status: z.enum(TRANSFER_STATUSES),
  from_shop_id: ShopIdSchema,
  to_shop_id: ShopIdSchema,
  product_id: UuidSchema,
  product_name: z.string(),
  crates_requested: DbInt,
  /** One of the two, by how the product is sold. */
  grams_amount: DbInt.nullable(),
  units_amount: DbInt.nullish(),
  already_resolved: z.boolean(),
  from_remaining_grams: DbInt.nullable().optional(),
  to_remaining_grams: DbInt.nullable().optional(),
  from_remaining_units: DbInt.nullable().optional(),
  to_remaining_units: DbInt.nullable().optional(),
});
export type TransferResolution = z.infer<typeof TransferResolutionSchema>;
