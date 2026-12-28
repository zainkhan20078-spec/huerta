"use client";

import { Check } from "lucide-react";
import { memo } from "react";
import { NAME_BELOW_PHOTO, ProductTile } from "@/components/product/ProductTile";
import { cn } from "@/lib/cn";
import type { Product, ShopId } from "@/lib/contracts";
import { isSafeImageSrc } from "@/lib/images";
import { formatCratesCount, formatPricePerKg, gramsToCrates } from "@/lib/money";
import { stockGrams, stockLevel, type InventoryGrams } from "@/lib/pos/catalog";

const ADDED_MARKER = (
  <span className="inline-flex size-10 items-center justify-center rounded-full bg-primary text-on-primary">
    <Check className="size-6" aria-hidden />
  </span>
);

/**
 * The name under a photo is read whole, never cut: the longer it is the smaller it is set, so that
 * two lines of a long name take the same 32 px as one line of a short one.
 */
function nameUnderPhoto(name: string): string {
  if (name.length > 40) return "text-sm leading-4";
  return name.length > 17 ? "text-base leading-4" : "text-xl leading-5";
}

/** One product button. Memoised: a realtime stock change re-renders only the cards whose stock changed. */
const ProductCard = memo(function ProductCard({
  product,
  stock,
  flashing,
  onSelect,
}: {
  product: Product;
  stock: number;
  flashing: boolean;
  onSelect: (product: Product) => void;
}) {
  const price = product.current_retail_price_per_kg;
  const out = stockLevel(stock, product.default_crate_weight_grams) === "out";
  // At a glance: how many crates are left, not how many grams.
  const stockText = out ? "Sin stock" : formatCratesCount(gramsToCrates(stock, product.default_crate_weight_grams));
  return (
    <button
      type="button"
      onClick={() => onSelect(product)}
      aria-label={`${product.name}, ${formatPricePerKg(price)}${product.is_promo ? ", oferta" : ""}, ${out ? "sin stock" : stockText}`}
      className={cn(
        "flex min-h-16 flex-col overflow-hidden rounded-card border bg-surface text-left shadow-key transition-transform duration-75 active:scale-[0.98] active:shadow-none",
        flashing ? "border-primary ring-4 ring-primary" : "border-line",
      )}
    >
      <ProductTile
        size="card"
        name={product.name}
        category={product.category_bracket}
        imageUrl={product.image_url}
        pricePerKg={price}
        promo={product.is_promo}
        marker={flashing ? ADDED_MARKER : undefined}
        soldOut={out}
      />
      {/* A tile without a photo already carries the name. Out-of-stock products stay sellable (the ledger may go negative). */}
      <span className="flex flex-col px-2 py-1.5 leading-snug">
        {NAME_BELOW_PHOTO && isSafeImageSrc(product.image_url) && (
          <span className="flex min-h-8 items-center">
            {/* The padding keeps the tails of g and p inside the clamped box. */}
            <span className={cn("cartel -my-px line-clamp-2 py-px hyphens-auto wrap-break-word", nameUnderPhoto(product.name), out && "text-ink-muted")}>{product.name}</span>
          </span>
        )}
        {/* One line height for both states, so a product running out never moves the rows below it. */}
        <span className={cn("num leading-5", out ? "text-base font-bold text-alert-ink" : "text-sm text-ink-muted")}>{stockText}</span>
      </span>
    </button>
  );
});

/**
 * Large touch cards. Memoised and never subscribed to the scale: a scale reading does not
 * re-render the grid (the till reads the weight at the instant of the tap).
 */
export const ProductGrid = memo(function ProductGrid({
  products,
  inventory,
  shopId,
  flashProductId,
  onSelect,
}: {
  products: readonly Product[];
  inventory: InventoryGrams;
  shopId: ShopId;
  flashProductId: string | null;
  onSelect: (product: Product) => void;
}) {
  return (
    // auto-rows-fr: one height for every row, whatever each card holds.
    <div className="grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 pb-3 max-sm:grid-cols-2 max-sm:gap-2">
      {products.map((p) => (
        <ProductCard key={p.id} product={p} stock={stockGrams(inventory, shopId, p.id)} flashing={flashProductId === p.id} onSelect={onSelect} />
      ))}
    </div>
  );
});
