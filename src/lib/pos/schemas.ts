import { z } from "zod";
import { GramsSchema, InventoryRowSchema, ProductSchema, ShopIdSchema, StockTransferSchema, UnitInventoryRowSchema, UuidSchema } from "@/lib/contracts";
import { FeatureOverrideSchema } from "@/lib/features/resolve";
import { DbInt } from "@/lib/supabase/values";

/**
 * POS-private wire schemas (cross-module contracts live in src/lib/contracts.ts).
 * Used on the server to parse RPC jsonb results and on the client to parse
 * poll responses and Realtime payloads (both untrusted shapes).
 */

/**
 * jsonb result of rpc till_snapshot() (inventory_snapshot() plus the feature switches).
 * max_ledger_id is null on an empty ledger. Unreadable switches never fail the stock.
 */
export const InventorySnapshotSchema = z.object({
  max_ledger_id: DbInt.nullable()
    .transform((id) => id ?? 0)
    .pipe(z.number().nonnegative()),
  rows: z.array(z.union([InventoryRowSchema, UnitInventoryRowSchema])),
  features: z.object({ overrides: z.array(FeatureOverrideSchema) }).nullish().catch(null),
});
export type InventorySnapshot = z.infer<typeof InventorySnapshotSchema>;

/** GET /api/pos/inventory response (ARCHITECTURE.md §4). */
export const PosInventoryResponseSchema = z.object({
  products: z.array(ProductSchema),
  inventory: z.array(InventoryRowSchema),
  max_ledger_id: z.number().int().nonnegative(),
  transfers: z.array(StockTransferSchema),
  /** The owner's feature switches; absent when the database could not say (the till keeps its own). */
  features: z.array(FeatureOverrideSchema).optional().catch(undefined),
});
export type PosInventoryResponse = z.infer<typeof PosInventoryResponseSchema>;

/** jsonb result of rpc request_stock_transfer(): the full row, including notification bookkeeping. */
export const RequestTransferRpcResultSchema = z.object({
  transfer: StockTransferSchema.extend({
    notified_at: z.string().nullable().optional(),
    notification_channel: z.string().nullable().optional(),
  }),
  duplicate: z.boolean(),
});

/** inventory_ledger row as delivered by Realtime (bigint columns arrive as numbers or strings). */
export const LedgerEventSchema = z
  .object({
    id: DbInt.pipe(z.number().positive()),
    shop_id: ShopIdSchema,
    product_id: UuidSchema,
    /** One of the two, by how the product is sold. */
    grams_delta: DbInt.nullable(),
    units_delta: DbInt.nullish(),
    /**
     * When it happened. A row of more than a minute ago may be one a count has taken back with a row of
     * its own, which a till does not receive: it then asks for the stock again instead of subtracting.
     */
    happened_at: z.string().nullish(),
  })
  .refine((e) => (e.grams_delta === null) !== (e.units_delta == null), { message: "grams_delta or units_delta, one of the two" });
export type LedgerEvent = z.infer<typeof LedgerEventSchema>;

/** Realtime DELETE payloads only carry the primary key (default replica identity). */
export const DeletedRowSchema = z.object({ id: UuidSchema });

// ---------------------------------------------------------------------------
// Merma (POST /api/pos/spoilage -> rpc record_spoilage)
// ---------------------------------------------------------------------------

export const SPOILAGE_NOTE_MAX = 200;

export const SpoilageRequestSchema = z.object({
  /** Client UUID, generated once per confirmation and reused on retries (idempotency key). */
  event_id: UuidSchema,
  shop_id: ShopIdSchema,
  product_id: UuidSchema,
  /** 1..100 000 g, the same bounds as record_spoilage. */
  grams: GramsSchema,
  /** Trimmed; a blank note is sent as no note. */
  note: z.string().trim().max(SPOILAGE_NOTE_MAX).optional(),
});
export type SpoilageRequest = z.infer<typeof SpoilageRequestSchema>;

/** jsonb result of rpc record_spoilage() and the route's 200/201 body. remaining_grams may be negative. */
export const SpoilageResponseSchema = z.object({
  ledger_id: DbInt.pipe(z.number().positive()),
  duplicate: z.boolean(),
  remaining_grams: DbInt,
});
export type SpoilageResponse = z.infer<typeof SpoilageResponseSchema>;
