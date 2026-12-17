import { PackageOpen } from "lucide-react";
import { CategoryIcon } from "@/components/product/CategoryIcon";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { groupDraftsByCategory, type ResolvedDraft } from "@/lib/admin/drafts";
import type { PricingState } from "@/lib/admin/pricing";
import type { CategoryBracket } from "@/lib/contracts";
import { formatInt } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { DraftProductCard } from "./DraftProductCard";

export interface DraftReviewListProps {
  drafts: readonly ResolvedDraft[];
  shops: readonly Shop[];
  /** Published lines still have crates to unload: they are listed instead of the empty state. */
  hasOpenPublished: boolean;
  onPricingChange: (invoiceLineId: string, next: PricingState) => void;
  onPromoChange: (invoiceLineId: string, isPromo: boolean) => void;
  onCorrect: (invoiceLineId: string) => void;
}

/** "Frutos Secos" -> "cat-Frutos-Secos" (aria-labelledby takes a space-separated id list). */
function headingId(category: CategoryBracket): string {
  return `cat-${category.replace(/ /g, "-")}`;
}

/** The price review: draft cards grouped by category (Fruta, Verdura, …), or the empty state. */
export function DraftReviewList({ drafts, shops, hasOpenPublished, onPricingChange, onPromoChange, onCorrect }: DraftReviewListProps) {
  if (drafts.length === 0) {
    return hasOpenPublished ? null : (
      <Card className="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <PackageOpen className="size-14 text-ink-faint" aria-hidden />
        <h2 className="text-xl font-bold">No hay productos pendientes</h2>
        <p className="text-ink-muted">Escanea las facturas del proveedor o añade un producto a mano para empezar la descarga.</p>
      </Card>
    );
  }

  return groupDraftsByCategory(drafts, (d) => d.line).map((group) => (
    <section key={group.category} aria-labelledby={headingId(group.category)} className="flex flex-col gap-3">
      <h2 id={headingId(group.category)} className="flex items-center gap-2 text-xl font-bold">
        <CategoryIcon category={group.category} className="size-6 text-primary" />
        {group.category}
        <Badge tone="neutral">{formatInt(group.items.length)}</Badge>
      </h2>
      <div className="flex flex-col gap-4">
        {group.items.map((d) => (
          <DraftProductCard key={d.line.invoice_line_id} draft={d} shops={shops} onPricingChange={onPricingChange} onPromoChange={onPromoChange} onCorrect={onCorrect} />
        ))}
      </div>
    </section>
  ));
}
