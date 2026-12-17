"use client";

import { useMemo } from "react";
import { resolveDraft, toDraftEdit, type ResolvedDraft } from "@/lib/admin/drafts";
import type { PricingState } from "@/lib/admin/pricing";
import type { DraftLineDto } from "@/lib/admin/types";
import { draftEditsStore, useDraftEdits } from "@/lib/client/draft-edits-store";

/**
 * The drafts with the owner's unsaved price edits merged in (resolveDraft), and the two
 * setters that persist a new edit. Edits live in the localStorage store keyed by
 * invoice_line_id, so they survive refreshes until the line is published.
 */
export function useDraftPriceEdits(drafts: readonly DraftLineDto[]) {
  const edits = useDraftEdits();
  const resolved = useMemo(() => drafts.map((d) => resolveDraft(d, edits[d.invoice_line_id])), [drafts, edits]);

  const save = (draft: ResolvedDraft, pricing: PricingState, isPromo: boolean) => {
    const now = Date.now();
    draftEditsStore.set(draft.line.invoice_line_id, toDraftEdit(pricing, isPromo, now), now);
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

  return { resolved, setPricing, setPromo };
}
