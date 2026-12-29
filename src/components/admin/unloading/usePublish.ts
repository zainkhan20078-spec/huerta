"use client";

import { publishDrafts } from "@/app/admin/unloading/actions";
import { useMutation } from "@/hooks/useMutation";
import type { PublishItem } from "@/lib/admin/pricing";
import { publishedMessage } from "@/lib/admin/publish-summary";
import type { DraftLineDto } from "@/lib/admin/types";
import { draftEditsStore } from "@/lib/client/draft-edits-store";

/**
 * "Publicar" in PublishConfirmModal: publish_invoice_lines, then forget the local price
 * edits of the published lines. `publish` resolves with the toast text, or null when it
 * failed (`error` is then set for <ErrorNotice>).
 */
export function usePublish(drafts: readonly DraftLineDto[], scaleList = false) {
  const mutation = useMutation(publishDrafts);

  /** `changed`: the lines that stayed because the shops' price is another one now, with both prices. */
  const publish = async (items: PublishItem[]): Promise<{ message: string; changed: string[] } | null> => {
    const outcome = await mutation.run({ items });
    if (!outcome.ok) return null;
    const { published, skipped } = outcome.data;
    draftEditsStore.remove(published.map((p) => p.invoice_line_id));
    // A skipped price is dropped, also one stored with the line: publishing again must not write it over the newer one.
    const now = Date.now();
    for (const { invoice_line_id: id, reason } of skipped) {
      const item = items.find((i) => i.invoice_line_id === id);
      const line = drafts.find((d) => d.invoice_line_id === id);
      if (reason !== "PRICE_CHANGED" || !item || !line) continue;
      draftEditsStore.set(id, { cost: line.cost_per_kg, markupInput: "", priceInput: "", source: "price", isPromo: item.is_promo, offerSet: true, iva: item.iva_percent, untouched: true, followShop: true, updatedAt: now }, now);
    }
    const names = new Map(drafts.map((d) => [d.invoice_line_id, d.product_name]));
    const named = skipped.map((s) => ({ reason: s.reason, product_name: names.get(s.invoice_line_id) ?? "Producto", message: s.message }));
    return {
      message: publishedMessage(published.length, named, scaleList),
      changed: named.filter((s) => s.reason === "PRICE_CHANGED").map((s) => `${s.product_name}: ${s.message}.`),
    };
  };

  return { publish, pending: mutation.pending, error: mutation.error };
}
