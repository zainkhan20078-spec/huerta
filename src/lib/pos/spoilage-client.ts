import type { LedgerEvent, SpoilageRequest, SpoilageResponse } from "./schemas";

/**
 * The ledger row the server wrote for a waste entry, to apply to the local stock at once.
 * Keyed by ledger_id, so the Realtime INSERT (or a replayed duplicate) is not counted twice.
 */
export function spoilageLedgerEvent(input: Pick<SpoilageRequest, "shop_id" | "product_id" | "grams">, result: SpoilageResponse): LedgerEvent {
  return { id: result.ledger_id, shop_id: input.shop_id, product_id: input.product_id, grams_delta: -input.grams };
}
