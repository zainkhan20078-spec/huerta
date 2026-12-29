import { z } from "zod";
import { ClosingInfoSchema, type ClosingInfo } from "@/lib/closing/types";
import { InventoryRowSchema, UnitInventoryRowSchema, type InventoryRow, type UnitInventoryRow } from "@/lib/contracts";
import { log, zodSummary } from "@/lib/log";
import { InventorySnapshotSchema, PosInventoryResponseSchema, type PosInventoryResponse } from "./schemas";

/**
 * The poll of a till that says its shop: GET /api/pos/inventory?v=2&shop=N. The stock as before, plus the
 * server's time, the shop's closing (today and the opening day before) and the goods sold by unit. A page
 * opened before it existed asks without `v` and gets what it always got.
 *
 * Neither the time nor the closing may ever fail the stock: what cannot be read is left out.
 */

const ClosingField = z.unknown().transform((value): ClosingInfo | null => {
  if (value === null || value === undefined) return null;
  const parsed = ClosingInfoSchema.safeParse(value);
  if (!parsed.success) log.warn("pos.poll.unreadable_closing", { issues: zodSummary(parsed.error) });
  return parsed.success ? parsed.data : null;
});
const ServerTimeField = z.string().optional().catch(undefined);

/** jsonb of rpc till_snapshot(p_shop_id). A database without the closing answers without the last two. */
export const TillSnapshotSchema = InventorySnapshotSchema.extend({ closing: ClosingField.optional(), server_time: ServerTimeField });
export type TillSnapshot = z.infer<typeof TillSnapshotSchema>;

const StockRowSchema = z.union([InventoryRowSchema, UnitInventoryRowSchema]);

export const TillPollResponseSchema = PosInventoryResponseSchema.extend({
  inventory: z.array(StockRowSchema),
  closing: ClosingField.optional(),
  server_time: ServerTimeField,
});
export type TillPollResponse = z.infer<typeof TillPollResponseSchema>;

/** What the till's screens work with. */
export interface TillPoll extends Omit<PosInventoryResponse, "inventory"> {
  /** With the goods sold by unit: the till leaves them out itself while their switch is off (tillProducts). */
  inventory: Array<InventoryRow | UnitInventoryRow>;
  closing?: ClosingInfo | null;
  server_time?: string;
}

/** Without goods sold by unit and their transfers: the screens cannot show them yet (specs I and J). */
export function weighedOnly<T extends Pick<TillPollResponse, "products" | "inventory" | "transfers">>(data: T): Omit<T, "inventory"> & { inventory: InventoryRow[] } {
  const byUnit = new Set(data.inventory.flatMap((row) => ("remaining_units" in row ? [row.product_id] : [])));
  return {
    ...data,
    products: data.products.filter((p) => !byUnit.has(p.id) && p.category_bracket !== "Envasados"),
    inventory: data.inventory.filter((row: InventoryRow | UnitInventoryRow): row is InventoryRow => "remaining_grams" in row),
    transfers: data.transfers.filter((t) => t.grams_amount !== null),
  };
}
