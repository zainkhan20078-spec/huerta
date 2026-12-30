"use client";

import { Trash2, X } from "lucide-react";
import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import type { Product, ShopId } from "@/lib/contracts";
import type { InventoryGrams, InventoryUnits, NotCurrentStock } from "@/lib/pos/catalog";
import { ProductGrid } from "./ProductGrid";
import { useTill } from "./till-context";
import { SaleTabBar } from "./SaleTabBar";
import { initialOf, LONG_LIST, productsFor, TOP_SCREEN, type SaleTab } from "./sale-tabs";

/** Why a tap was refused ("Esperando peso estable", "Máximo 200 líneas…"). */
export interface TapNotice {
  tone: "warn" | "error";
  text: string;
  /** A second tap with the same weighing, ignored: offers to add this product anyway. */
  again?: Product;
}

export interface SaleViewProps {
  products: readonly Product[];
  inventory: InventoryGrams;
  units: InventoryUnits;
  notCurrent: NotCurrentStock;
  /** Units of the flashing product on the ticket. */
  flashUnits?: number;
  shopId: ShopId;
  category: SaleTab;
  onCategoryChange: (category: SaleTab) => void;
  /** Ids for "Más vendidos", most sold first. */
  popular: readonly string[];
  /** Merma mode: a tap records spoilage instead of adding a ticket line. */
  spoilageActive: boolean;
  /** Absent with the till off: the merma is then all there is, and it cannot be left. */
  onExitSpoilage?: () => void;
  /** This tablet does not sell: the merma banner says so. */
  tillOff?: boolean;
  notice: TapNotice | null;
  /** The card that just added a line (green check for a moment). */
  flashProductId: string | null;
  onSelect: (product: Product) => void;
  /** Adds a product the same weighing already has (TapNotice.again). */
  onAddAgain: (product: Product) => void;
  /** Keys beside the tabs in a low window (ShortScreenWeights). */
  lead?: ReactNode;
  /** The catalog has not loaded even once: an empty grid must not say there are no products. */
  neverLoaded?: boolean;
}

function emptyText(products: number, neverLoaded: boolean): string {
  if (products > 0) return "No hay productos en esta categoría.";
  return neverLoaded ? "Sin catálogo todavía. Reintentando…" : "Todavía no hay productos publicados. Publícalos en Descarga y precios.";
}

/** The "Venta" screen beside the ticket: category tabs, merma banner and the product grid. */
export function SaleView({ products, inventory, units, notCurrent, flashUnits, shopId, category, onCategoryChange, popular, spoilageActive, onExitSpoilage, tillOff = false, notice, flashProductId, onSelect, onAddAgain, lead, neverLoaded = false }: SaleViewProps) {
  const today = useTill().clock.day();
  const visible = useMemo(() => productsFor(category, products, popular), [category, products, popular]);
  const secondFrom = category === "top" ? visible.find((p) => popular.indexOf(p.id) >= TOP_SCREEN)?.id : undefined;
  // "Más vendidos" is short and ordered by sales; only long lists by name offer the jump.
  const letters = useMemo(() => (category !== "top" && visible.length > LONG_LIST ? [...new Set(visible.map((p) => initialOf(p.name)))] : null), [category, visible]);
  // A tab tap starts at the top of its list (it is also the way back up from a long scroll).
  // Keeping the old offset would drop the cashier in the middle of the alphabet.
  const gridBox = useRef<HTMLDivElement>(null);
  const selectCategory = useCallback(
    (next: SaleTab) => {
      if (gridBox.current) gridBox.current.scrollTop = 0;
      onCategoryChange(next);
    },
    [onCategoryChange],
  );
  const jumpTo = useCallback((letter: string) => {
    const box = gridBox.current;
    const tile = box?.querySelector(`[data-initial="${letter}"]`);
    if (!box || !tile) return;
    // Where the page scrolls (a short window), the grid has no scroll of its own.
    if (box.scrollHeight <= box.clientHeight) tile.scrollIntoView({ block: "start" });
    else box.scrollTop += tile.getBoundingClientRect().top - box.getBoundingClientRect().top - 4;
  }, []);
  return (
    // min-w-0: the grid and the tabs may never push the ticket column off-screen (1024 px tablets).
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 max-sm:gap-1 max-sm:px-1 max-sm:py-0.5 short:flex-none low:gap-1.5 low:px-2 low:py-0.5 snug:gap-1.5 snug:py-1.5 big-text:flex-none">
      {/* A tap notice is drawn over the tabs, never above the grid: no product moves under a finger. */}
      <div className="relative">
        <SaleTabBar value={category} products={products} onChange={selectCategory} letters={letters} onJump={jumpTo} lead={lead} />
        {notice && (
          // 2px past the bottom, to cover the tabs' key edge as well.
          <div className="pointer-events-none absolute inset-x-0 top-0 -bottom-0.5 z-10">
            <Notice
              tone={notice.tone}
              fill
              action={
                notice.again && (
                  // Only the key takes taps: the rest still reaches the tabs underneath.
                  <Button className="pointer-events-auto -my-1 shrink-0" onClick={() => notice.again && onAddAgain(notice.again)}>
                    Añadir otra vez
                  </Button>
                )
              }
            >
              <span className="text-lg font-semibold max-sm:text-base">{notice.text}</span>
            </Notice>
          </div>
        )}
      </div>
      {spoilageActive && (
        <div role="status" className="flex items-center gap-3 rounded-card border-2 border-alert bg-alert-soft py-1 pr-1 pl-4 text-alert-ink snug:py-0">
          <Trash2 className="size-7 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1 text-xl font-semibold max-sm:text-base">
            {tillOff ? "La caja está apagada en esta tablet: aquí no se vende. Merma: toca lo que vas a tirar." : "Merma: toca lo que vas a tirar."}
            <InEnglish as="span" inherit className="block">
              {tillOff ? "No sales on this tablet. Waste: tap what you throw away." : "Waste: tap what you throw away."}
            </InEnglish>
          </p>
          {onExitSpoilage && (
            <Button variant="ghost" icon={<X className="size-6" aria-hidden />} onClick={onExitSpoilage} className="shrink-0">
              Salir
            </Button>
          )}
        </div>
      )}
      {/* The margin and padding leave room for the tiles' focus ring and edge. */}
      <div ref={gridBox} className="-m-1 min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 short:flex-none short:overflow-visible big-text:flex-none big-text:overflow-visible">
        {visible.length === 0 ? (
          <p className="py-4 text-lg text-ink-muted">{emptyText(products.length, neverLoaded)}</p>
        ) : (
          <ProductGrid products={visible} inventory={inventory} units={units} notCurrent={notCurrent} today={today} shopId={shopId} flashProductId={flashProductId} flashUnits={flashUnits} secondFrom={secondFrom} onSelect={onSelect} />
        )}
      </div>
    </main>
  );
}
