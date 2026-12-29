"use client";

import { useState } from "react";
import { madridToday } from "@/lib/time";
import type { IvaRate } from "@/lib/contracts";

import { deliveryLabel, groupDraftsByCategory, type ResolvedDraft } from "@/lib/admin/drafts";
import type { PricingState } from "@/lib/admin/pricing";
import { cn } from "@/lib/cn";
import type { CategoryBracket } from "@/lib/contracts";
import { categoryLabel } from "@/lib/day-close/ledger";
import { useFeature } from "@/lib/features/client";
import { formatInt } from "@/lib/money";
import { searchText } from "@/lib/day-close/view";
import type { Shop } from "@/lib/shops";
import { CountPill } from "../CountPill";
import { SearchField } from "../SearchField";
import { DRAFT_CELL, DRAFT_GRID, DraftRow } from "./DraftRow";

/** From this many products on, the list can be searched. */
const SEARCH_FROM = 60;

export interface DraftListProps {
  drafts: readonly ResolvedDraft[];
  shops: readonly Shop[];
  onIva: (productId: string, rate: IvaRate) => void;
  onOpen: (invoiceLineId: string) => void;
  onPricingChange: (invoiceLineId: string, next: PricingState) => void;
  onPromoChange: (invoiceLineId: string, isPromo: boolean) => void;
  onCorrect: (invoiceLineId: string) => void;
  onUnitsPerCase?: (invoiceLineId: string, units: number | undefined) => void;
  onTerms?: (invoiceLineId: string) => void;
  onSoldBy?: (invoiceLineId: string) => void;
}

/** "Frutos Secos" -> "cat-Frutos-Secos" (aria-labelledby takes a space-separated id list). */
function headingId(category: CategoryBracket): string {
  return `cat-${category.replace(/ /g, "-")}`;
}

/** The labels of every row, once, over the same columns; the fields say their own to a screen reader. */
function ColumnHeads() {
  const offers = useFeature("offers");
  // The figures end where those inside a field do.
  const head = "pr-3.25 text-right";
  return (
    <div
      aria-hidden
      className={cn("sticky top-[var(--demo-strip,0px)] z-10 items-end gap-y-1 rounded-t-[7px] bg-pizarra px-4 py-2 text-sm font-semibold text-tiza max-md:hidden", DRAFT_GRID)}
    >
      <span className="md:col-span-2">Producto</span>
      <span className={head}>Coste, €/kg</span>
      <span className={head}>Cajas</span>
      <span className={DRAFT_CELL.presets}>Márgenes rápidos</span>
      <span className={cn(head, DRAFT_CELL.margin)}>Margen, %</span>
      <span className={cn(head, DRAFT_CELL.price)}>Precio, €/kg</span>
      {offers && <span className={cn("text-center", DRAFT_CELL.offer)}>OFERTA</span>}
    </div>
  );
}

/** What waits to be published, one row each, by category. The delivery is said once when it is one. */
export function DraftList({ drafts, shops, onIva, onOpen, onPricingChange, onPromoChange, onCorrect, onUnitsPerCase, onTerms, onSoldBy }: DraftListProps) {
  const [query, setQuery] = useState("");

  const today = madridToday();
  const deliveries = [...new Set(drafts.map((d) => deliveryLabel(d.line)))];
  const needle = searchText(query.trim());
  const shown = needle === "" ? drafts : drafts.filter((d) => searchText(d.line.product_name).includes(needle));
  const groups = groupDraftsByCategory(shown, (d) => d.line);

  return (
    <section aria-labelledby="drafts-heading">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="drafts-heading" className="flex items-center gap-2 text-xl font-bold">
            Por publicar
            <CountPill count={drafts.length} />
          </h2>
          <p className="num text-ink-muted">
            {deliveries.length === 1 ? `${deliveries[0]}.` : `De ${deliveries.length} entregas.`}
            {drafts.some((d) => d.edited) && " Lo que cambias se guarda en este dispositivo hasta publicar."}
          </p>
        </div>
        {drafts.length >= SEARCH_FROM && <SearchField label="Buscar producto" value={query} onValueChange={setQuery} className="w-full sm:w-80" />}
      </div>
      {groups.length === 0 ? (
        <p className="text-ink-muted">Ningún producto con ese nombre.</p>
      ) : (
        <div className="rounded-card border border-line bg-surface">
          <ColumnHeads />
          {groups.map((group, i) => (
            <section key={group.category} aria-labelledby={headingId(group.category)}>
              <h3 id={headingId(group.category)} className={cn("flex h-10 items-center gap-1.5 bg-canvas px-3 font-semibold md:px-4", i === 0 ? "max-md:rounded-t-[7px] md:border-t md:border-line" : "border-t border-line")}>
                {categoryLabel(group.category)} <span className="num text-sm text-ink-muted">{formatInt(group.items.length)}</span>
                {group.category === "Envasados" && <span className="text-sm font-normal text-ink-muted">, coste y precio por unidad</span>}
              </h3>
              {group.items.map((d) => (
                <DraftRow
                  key={d.line.invoice_line_id}
                  draft={d}
                  shops={shops}
                  withDelivery={deliveries.length > 1}

                  today={today}
                  onIva={(rate) => onIva(d.line.product_id, rate)}
                  onOpen={onOpen}
                  onPricingChange={onPricingChange}
                  onPromoChange={onPromoChange}
                  onCorrect={onCorrect}
                  onUnitsPerCase={onUnitsPerCase}
                  onTerms={onTerms}
                  onSoldBy={onSoldBy}
                />
              ))}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
