import { z } from "zod";
import type { Entry } from "@/lib/offline/outbox";
import { DbInt } from "@/lib/supabase/values";
import type { LedgerEvent, SpoilageRequest, SpoilageResponse } from "./schemas";

/**
 * The ledger row the server wrote for a waste entry, to apply to the local stock at once.
 * Keyed by ledger_id, so the Realtime INSERT (or a replayed duplicate) is not counted twice.
 */
export function spoilageLedgerEvent(input: Pick<SpoilageRequest, "shop_id" | "product_id" | "grams">, result: SpoilageResponse): LedgerEvent {
  return { id: result.ledger_id, shop_id: input.shop_id, product_id: input.product_id, grams_delta: -input.grams };
}

/** All that is needed of the answer to a waste entry, by weight or by unit. */
const LedgerIdSchema = z.object({ ledger_id: DbInt.pipe(z.number().positive()) });

/**
 * The ledger rows of the waste this tablet has delivered, for a till opened from a copy made before: grams off the grams,
 * units off the units. Not what a later count has put right.
 */
export function deliveredWaste(entries: readonly Entry[]): LedgerEvent[] {
  const countedAfter = (seq: number, id: string) => entries.some((e) => e.seq > seq && e.event.kind === "counts" && e.event.payload.items.some((i) => i.product_id === id));
  return entries.flatMap(({ state, seq, event, result }): LedgerEvent[] => {
    const answer = LedgerIdSchema.safeParse(result);
    if (state !== "delivered" || event.kind !== "waste" || !answer.success || countedAfter(seq, event.payload.product_id)) return [];
    const { product_id, grams, units } = event.payload;
    const row = { id: answer.data.ledger_id, shop_id: event.shop_id, product_id };
    return units !== undefined ? [{ ...row, grams_delta: null, units_delta: -units }] : grams !== undefined ? [{ ...row, grams_delta: -grams }] : [];
  });
}
