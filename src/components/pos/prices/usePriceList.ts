"use client";

import { useDraft } from "@/hooks/useDraft";
import { EMPTY_DRAFT, PriceDraftSchema, waitingRows, type PriceDraft } from "@/lib/closing/prices";
import type { ChangedPrice } from "@/lib/closing/types";
import { useTill } from "../till-context";

export interface PriceList {
  /** false: neither the server nor this tablet has ever had the list. */
  known: boolean;
  /** The server's list, or the last one this tablet had. */
  list: readonly ChangedPrice[];
  /** What of it is still to be keyed in. */
  waiting: ChangedPrice[];
  draft: PriceDraft;
  save(draft: PriceDraft): void;
}

export function usePriceList(): PriceList {
  const { shop, closing, outbox, clock } = useTill();
  // Of no day: ticks and the last list stay until the list itself changes.
  const [stored, save] = useDraft(shop.id, null, "prices", PriceDraftSchema);
  const draft = stored ?? EMPTY_DRAFT;
  const list = closing?.prices ?? draft.list;
  return {
    known: Boolean(closing?.prices) || stored !== null,
    list,
    waiting: waitingRows(list, outbox.entries("prices_set"), clock.wrongBy()),
    draft,
    save,
  };
}

/** For the count on the key. */
export function usePriceCount(): number {
  return usePriceList().waiting.length;
}
