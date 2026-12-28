"use client";

import { Trash2, X } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import type { Product, ShopId } from "@/lib/contracts";
import { filterProducts, type InventoryGrams, type PosCategory } from "@/lib/pos/catalog";
import { CategoryTabs } from "./CategoryTabs";
import { ProductGrid } from "./ProductGrid";

/** Why a tap was refused ("Esperando peso estable", "Máximo 200 líneas…"). */
export interface TapNotice {
  tone: "warn" | "error";
  text: string;
}

export interface SaleViewProps {
  products: readonly Product[];
  inventory: InventoryGrams;
  shopId: ShopId;
  category: PosCategory;
  onCategoryChange: (category: PosCategory) => void;
  /** Merma mode: a tap records spoilage instead of adding a ticket line. */
  spoilageActive: boolean;
  /** Absent with the till off: the merma is then all there is, and it cannot be left. */
  onExitSpoilage?: () => void;
  notice: TapNotice | null;
  /** The card that just added a line (green check for a moment). */
  flashProductId: string | null;
  onSelect: (product: Product) => void;
}

/** The "Venta" screen beside the ticket: category tabs, merma banner, tap notices and the product grid. */
export function SaleView({ products, inventory, shopId, category, onCategoryChange, spoilageActive, onExitSpoilage, notice, flashProductId, onSelect }: SaleViewProps) {
  const visible = useMemo(() => filterProducts(products, category), [products, category]);
  return (
    // min-w-0: the grid and the tabs may never push the ticket column off-screen (1024 px tablets).
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3">
      <CategoryTabs value={category} onChange={onCategoryChange} />
      {spoilageActive && (
        <div role="status" className="flex items-center gap-3 rounded-2xl border-2 border-alert bg-alert-soft py-1 pl-4 pr-1 text-alert">
          <Trash2 className="size-7 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1 text-xl font-semibold">{onExitSpoilage ? "Modo merma: pesa y toca el producto" : "Merma: toca el producto y pesa o escribe los kilos"}</p>
          {onExitSpoilage && (
            <Button variant="ghost" icon={<X className="size-6" aria-hidden />} onClick={onExitSpoilage} className="shrink-0">
              Salir
            </Button>
          )}
        </div>
      )}
      {notice && (
        <Notice tone={notice.tone}>
          <span className="text-lg font-semibold">{notice.text}</span>
        </Notice>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <p className="p-8 text-center text-lg text-ink-muted">{products.length === 0 ? "Todavía no hay productos publicados." : "No hay productos en esta categoría."}</p>
        ) : (
          <ProductGrid products={visible} inventory={inventory} shopId={shopId} flashProductId={flashProductId} onSelect={onSelect} />
        )}
      </div>
    </main>
  );
}
