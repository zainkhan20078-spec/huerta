import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { blockedSentence, type PublishSummary } from "@/lib/admin/publish-summary";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { publishTitle, useScaleList } from "./useScaleList";

/**
 * Kept at the bottom of the screen, on the page's left edge: "Publicar en las 3 tiendas" (or "Publicar precios") and how
 * much that is. The owner toast sits just above it (ToastPlacement "owner"). `waiting`: the list on the screen is about to
 * change, so nothing is published from it; `arriving`: for a product added by hand. Its sentence is one line on a phone and
 * does not name it (the toast just has): a long name made the bar grow under the toast, which then covered the words.
 */
export function PublishBar({ summary, shops, arriving = false, waiting = false, onOpen }: { summary: PublishSummary; shops: readonly Shop[]; arriving?: boolean; waiting?: boolean; onOpen: () => void }) {
  const title = publishTitle(useScaleList(shops));
  const blocked = summary.blocked.length;
  const crates = summary.unassigned.reduce((acc, u) => acc + u.crates, 0);
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="flex max-w-[90rem] items-center gap-x-4 gap-y-2 px-4 max-sm:flex-col-reverse max-sm:items-stretch lg:px-6">
        <Button variant="primary" size="lg" onClick={onOpen} loading={waiting} icon={<CheckCheck className="size-6" aria-hidden />}>
          {title}
        </Button>
        {waiting ? (
          <p role="status" className="text-ink-muted">
            {arriving ? "El producto añadido ya llega a la lista…" : "Llegan los productos de la factura…"}
          </p>
        ) : blocked > 0 ? (
          <p role="alert" className="num font-semibold text-alert-ink">
            {blockedSentence(summary.blocked)}
          </p>
        ) : (
          <p className="num text-ink-muted">
            {formatCount(summary.totalLines, { one: "producto", other: "productos" })}
            {crates > 0 && `, ${formatCount(crates, CRATE_WORDS)} sin asignar`}.
          </p>
        )}
      </div>
    </div>
  );
}
