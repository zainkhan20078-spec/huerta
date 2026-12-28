"use client";

import { useMemo } from "react";
import { resolveDraft, toDraftEdit, type ResolvedDraft } from "@/lib/admin/drafts";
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

  const save = (draft: ResolvedDraft, pricing: PricingState, isPromo: boolean, iva = edits[draft.line.invoice_line_id]?.iva) => {
    const now = Date.now();
    draftEditsStore.set(draft.line.invoice_line_id, toDraftEdit(pricing, isPromo, now, iva), now);
  };
  const find = (id: string) => resolved.find((r) => r.line.invoice_line_id === id);

  const setPricing = (id: string, pricing: PricingState) => {
    const draft = find(id);
    if (draft) save(draft, pricing, draft.isPromo);
  };
  const setPromo = (id: string, isPromo: boolean) => {
    const draft = find(id);
    if (draft) save(draft, draft.pricing, isPromo);
  };
  /** A rate is a product's: the answer holds for every waiting line of it. */
  const setIva = (productId: string, iva: IvaRate) => {
    for (const draft of resolved) {
      if (draft.line.product_id === productId) save(draft, withIva(draft.pricing, iva), draft.isPromo, iva);
    }
  };

  return { resolved, setPricing, setPromo, setIva };
}
