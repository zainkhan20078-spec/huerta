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
export function usePublish(drafts: readonly DraftLineDto[]) {
  const mutation = useMutation(publishDrafts);

  const publish = async (items: PublishItem[]): Promise<string | null> => {
    const outcome = await mutation.run({ items });
    if (!outcome.ok) return null;
    const { published, skipped } = outcome.data;
    draftEditsStore.remove(published.map((p) => p.invoice_line_id));
    const names = new Map(drafts.map((d) => [d.invoice_line_id, d.product_name]));
    return publishedMessage(
      published.length,
      skipped.map((s) => ({ product_name: names.get(s.invoice_line_id) ?? "Producto", message: s.message })),
    );
  };

  return { publish, pending: mutation.pending, error: mutation.error };
}
