"use client";

import { Pencil } from "lucide-react";
import { ProductTile } from "@/components/product/ProductTile";
import { Badge, PromoBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { draftImageUrl, draftLineSubtitle, type ResolvedDraft } from "@/lib/admin/drafts";
import { useFeature } from "@/lib/features/client";
import { validatePricing, type PricingState } from "@/lib/admin/pricing";
import { formatCostPerKg, formatInt, formatPricePerKg, formatStockKg } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { formatDateMadrid } from "@/lib/time";
import { CrateChips } from "./CrateChips";
import { PricingFields } from "./PricingFields";

export interface DraftProductCardProps {
  draft: ResolvedDraft;
  shops: readonly Shop[];
  onPricingChange: (invoiceLineId: string, next: PricingState) => void;
  onPromoChange: (invoiceLineId: string, isPromo: boolean) => void;
  onCorrect: (invoiceLineId: string) => void;
}

/**
 * One draft invoice line in the price review list. From sm up the left column previews
 * the till button (photo or name, with its price card); on phones a small thumbnail
 * sits beside the name so the price fields come first.
 */
export function DraftProductCard({ draft, shops, onPricingChange, onPromoChange, onCorrect }: DraftProductCardProps) {
  const { line, pricing, edited } = draft;
  const offers = useFeature("offers");
  const isPromo = offers && draft.isPromo;
  const id = line.invoice_line_id;
  const invalid = validatePricing(pricing).length > 0;
  const tile = { name: line.product_name, category: line.category_bracket, imageUrl: draftImageUrl(line) };

  return (
    <Card tone={invalid ? "alert" : "default"} className="p-4">
      <article aria-labelledby={`${id}-name`} className="grid gap-4 sm:grid-cols-[minmax(0,15rem)_1fr]">
        <ProductTile size="card" {...tile} pricePerKg={pricing.price ?? undefined} promo={isPromo} className="hidden self-start rounded-card border border-line sm:block" />

        <div className="flex min-w-0 flex-col gap-4">
          <header className="grid grid-cols-[5rem_1fr] items-start gap-3 sm:grid-cols-1">
            <ProductTile size="thumb" {...tile} className="rounded-card border border-line sm:hidden" />
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 id={`${id}-name`} className="text-xl font-bold">
                  {line.product_name}
                </h3>
                {line.needs_review && <Badge tone="warn">Revisar</Badge>}
                {!line.product_is_active && <Badge tone="neutral">Nuevo</Badge>}
                {/* From sm up the tile shows OFERTA. */}
                {isPromo && (
                  <span className="sm:hidden">
                    <PromoBadge />
                  </span>
                )}
              </div>
              <p className="text-sm text-ink-muted">{draftLineSubtitle(line)}</p>
              {line.raw_product_name && line.raw_product_name !== line.product_name && <p className="text-sm text-ink-faint">En la factura: {line.raw_product_name}</p>}
              <p className="num text-sm text-ink-faint">{formatDateMadrid(`${line.invoice_date}T12:00:00Z`)}</p>
            </div>
          </header>

          <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <div>
              <dt className="text-sm font-semibold text-ink-muted">Coste proveedor</dt>
              <dd className="num text-lg font-bold">{formatCostPerKg(line.cost_per_kg)}</dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-ink-muted">Cajas descargadas</dt>
              <dd className="text-lg font-bold">
                <span className="num">
                  {formatInt(line.crates_unloaded)} / {formatInt(line.crates_bought)}
                </span>
                <span className="num block text-sm font-normal text-ink-muted">{formatStockKg(line.total_weight_grams)}</span>
              </dd>
            </div>
            <div className="col-span-2 md:col-span-1">
              <dt className="text-sm font-semibold text-ink-muted">Precio actual en tienda</dt>
              <dd className="num text-lg font-bold">{line.product_is_active ? formatPricePerKg(line.product_current_price_per_kg) : "Producto nuevo"}</dd>
            </div>
          </dl>

          <div className="flex flex-col gap-2">
            <CrateChips line={line} shops={shops} />
            {line.events.length > 0 && (
              <Button variant="secondary" icon={<Pencil className="size-5" aria-hidden />} onClick={() => onCorrect(id)} className="self-start">
                Corregir
              </Button>
            )}
          </div>

          <PricingFields
            idPrefix={id}
            state={pricing}
            onChange={(next) => onPricingChange(id, next)}
            isPromo={isPromo}
            onPromoChange={(next) => onPromoChange(id, next)}
          />
          {edited && <p className="text-sm text-ink-faint">Cambios guardados en este dispositivo hasta publicar.</p>}
        </div>
      </article>
    </Card>
  );
}
