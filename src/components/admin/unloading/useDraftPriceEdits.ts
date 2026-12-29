"use client";

import { useMemo } from "react";
import { resolveDraft, shopPriceOf, toDraftEdit, type DraftEdit, type ResolvedDraft } from "@/lib/admin/drafts";
import { withIva, type PricingState } from "@/lib/admin/pricing";
import type { DraftLineDto } from "@/lib/admin/types";
import { draftEditsStore, useDraftEdits } from "@/lib/client/draft-edits-store";
import type { IvaRate } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";

/**
 * The drafts with the owner's unsaved price edits merged in (resolveDraft), and the three
 * setters that persist a new edit. Edits live in the localStorage store keyed by
 * invoice_line_id, so they survive refreshes until the line is published.
 */
export function useDraftPriceEdits(drafts: readonly DraftLineDto[]) {
  const edits = useDraftEdits();
  const keepPrice = useFeature("keep_price");
  const resolved = useMemo(() => drafts.map((d) => resolveDraft(d, edits[d.invoice_line_id], keepPrice)), [drafts, edits, keepPrice]);

  const save = (draft: ResolvedDraft, pricing: PricingState, isPromo: boolean, tapped: { iva?: IvaRate; offer?: boolean; price?: boolean; terms?: Pick<DraftEdit, "unitsPerCase" | "offer" | "min"> }) => {
    const now = Date.now();
    const id = draft.line.invoice_line_id;
    const before = edits[id];
    const priced = tapped.price === true || (before !== undefined && !before.untouched && draft.pricing.price !== null);
    const terms = { unitsPerCase: before?.unitsPerCase, offer: before?.offer, min: before?.min, ...tapped.terms };
    const saw = { shopPrice: shopPriceOf(draft.line), untouched: !priced, offerSet: tapped.offer === true || before?.offerSet === true, ...(!priced && before?.followShop ? { followShop: true } : {}), ...terms };
    draftEditsStore.set(id, toDraftEdit(pricing, isPromo, now, tapped.iva ?? before?.iva, saw), now);
  };
  /** The case, the offer or the minimum of one line by the case. */
  const setUnitTerms = (id: string, terms: Pick<DraftEdit, "unitsPerCase" | "offer" | "min">) => {
    const draft = find(id);
    if (draft) save(draft, draft.pricing, draft.isPromo, { terms });
  };
  const find = (id: string) => resolved.find((r) => r.line.invoice_line_id === id);

  const setPricing = (id: string, pricing: PricingState) => {
    const draft = find(id);
    // Leaving a field as it was hands back the same state: nothing was typed.
    if (draft && pricing !== draft.pricing) save(draft, pricing, draft.isPromo, { price: true });
  };
  const setPromo = (id: string, isPromo: boolean) => {
    const draft = find(id);
    if (draft) save(draft, draft.pricing, isPromo, { offer: true });
  };
  /** A rate is a product's: the answer holds for every waiting line of it. */
  const setIva = (productId: string, iva: IvaRate) => {
    for (const draft of resolved) {
      if (draft.line.product_id === productId) save(draft, withIva(draft.pricing, iva), draft.isPromo, { iva });
    }
  };

  return { resolved, setPricing, setPromo, setIva, setUnitTerms };
}
