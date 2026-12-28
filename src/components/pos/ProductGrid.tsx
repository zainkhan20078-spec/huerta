"use client";

import { Check } from "lucide-react";
import { memo } from "react";
import { NAME_BELOW_PHOTO, ProductTile } from "@/components/product/ProductTile";
import { cn } from "@/lib/cn";
import type { Product, ShopId } from "@/lib/contracts";
import { isSafeImageSrc } from "@/lib/images";
import { formatCratesCount, formatPricePerKg, gramsToCrates } from "@/lib/money";
import { stockGrams, stockLevel, type InventoryGrams } from "@/lib/pos/catalog";
import { initialOf } from "./sale-tabs";

const ADDED_MARKER = (
  <span className="inline-flex size-10 items-center justify-center rounded-full bg-primary text-on-primary">
    <Check className="size-6" aria-hidden />
  </span>
);

/**
 * The name under a photo is condensed 20 px on one line, and steps down to two lines of 16 or
 * 14 px so it is read whole in the same 32 px (less room when the stock is written beside it).
 */
function nameUnderPhoto(name: string, beside: boolean): string {
  if (name.length <= (beside ? 9 : 15)) return "text-xl leading-6";
  return name.length <= (beside ? 22 : 34) ? "text-base leading-4" : "text-sm leading-4";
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
  const level = stockLevel(stock, product.default_crate_weight_grams);
  const out = level === "out";
  const crates = formatCratesCount(gramsToCrates(stock, product.default_crate_weight_grams));
  // The tile says the stock only under one crate; grey already marks a product that ran out.
  // Under 0,05 crates the count would read "0 cajas": say there is little instead.
  const stockText = level === "ok" ? null : out ? "Sin stock" : gramsToCrates(stock, product.default_crate_weight_grams) < 0.05 ? "Queda poco" : crates;
  const photo = NAME_BELOW_PHOTO && isSafeImageSrc(product.image_url);
  return (
    <button
      type="button"
      data-initial={initialOf(product.name)}
      onClick={() => onSelect(product)}
      aria-label={`${product.name}, ${formatPricePerKg(price)}${product.is_promo ? ", oferta" : ""}, ${out ? "sin stock" : crates}`}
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
        // Narrow phones: a little less picture, so two rows still fit.
        className="max-[24rem]:aspect-[3/2]"
      />
      {/* One 32 px line under the picture: the name of a photo tile, and the stock when short. */}
      <span className="flex h-8 w-full items-center gap-2 px-2">
        {photo && (
          // The padding keeps the tails of g and p inside the clamped box.
          <span className={cn("cartel -my-px line-clamp-2 min-w-0 flex-1 py-px hyphens-auto wrap-break-word", nameUnderPhoto(product.name, stockText !== null), out && "text-ink-muted")}>{product.name}</span>
        )}
        {stockText !== null && <span className="num ml-auto shrink-0 text-sm text-ink-muted">{stockText}</span>}
      </span>
    </button>
  );
});

/**
 * Large touch cards, all one height (the 4:3 picture and one line). Memoised and never
 * subscribed to the scale: a scale reading does not re-render the grid (the till reads the
 * weight at the instant of the tap).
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
    <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 pb-3 max-sm:grid-cols-2 max-sm:gap-2">
      {products.map((p) => (
        <ProductCard key={p.id} product={p} stock={stockGrams(inventory, shopId, p.id)} flashing={flashProductId === p.id} onSelect={onSelect} />
      ))}
    </div>
  );
});
