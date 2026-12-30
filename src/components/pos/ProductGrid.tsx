"use client";

import { Check } from "lucide-react";
import { memo, useState } from "react";
import { NAME_BELOW_PHOTO, ProductTile } from "@/components/product/ProductTile";
import { cn } from "@/lib/cn";
import { crateGramsOrNull } from "@/lib/crates";
import type { Product, ShopId } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { isSafeImageSrc } from "@/lib/images";
import { formatCount, formatCratesCount, formatEur, formatPricePerKg, gramsToCrates, UNIT_WORDS } from "@/lib/money";
import { offerSign } from "@/lib/offer-text";
import { shownStockOf, stockLevel, type InventoryGrams, type InventoryUnits, type NotCurrentStock } from "@/lib/pos/catalog";
import { offerOf } from "@/lib/pos/sale-items";
import { shownUnitsOf, soldByUnit, unitLevel } from "@/lib/pos/unit-stock";
import { NO_STOCK_DATA, type ShownStock } from "@/lib/stock";
import { initialOf } from "./sale-tabs";
import { countedDay, countedFigure, countedOut, underOne } from "./stock-words";

const ADDED_MARKER = (
  <span className="inline-flex size-10 items-center justify-center rounded-full bg-primary text-on-primary">
    <Check className="size-6" aria-hidden />
  </span>
);

/** The name under a photo: one size for all, on two lines of the same 32 px when it needs them. */
const NAME_UNDER_PHOTO = "text-base leading-4 low:text-sm";

/** What a tile says of its stock: the words on it, what is read out after the price, and whether it is grey. */
interface TileStock {
  text: string | null;
  spoken: string | null;
  out: boolean;
}

/** Where the till is off the tile says nothing: the scale sells without a record. */
const NO_STOCK: TileStock = { text: null, spoken: null, out: false };

function tileStock(stock: ShownStock, crateGrams: number, today: string): TileStock {
  // A crate weight stored by mistake counts nothing in crates: only "Sin stock" is said.
  const crate = crateGramsOrNull(crateGrams);
  const said = (text: string, out = false): TileStock => ({ text, spoken: text, out });
  if (stock.kind === "unknown") return said(NO_STOCK_DATA);
  if (stock.kind === "counted") {
    if (countedOut(stock)) return said("Sin stock", true);
    // "Nada", and goods have come in since: how much is there now nobody has said.
    return said(stock.quantity.amount <= 0 ? NO_STOCK_DATA : `${countedDay(stock.at, today)}: ${countedFigure(stock)}`);
  }
  const grams = stock.quantity.amount;
  const level = stockLevel(grams, crate ?? 0);
  const out = level === "out";
  const crates = crate === null ? null : formatCratesCount(grams < crate ? underOne(gramsToCrates(grams, crate)) : gramsToCrates(grams, crate));
  // The tile says the stock only under one crate; grey already marks a product that ran out.
  // Under 0,05 crates the count would read "0 cajas": say there is little instead.
  const text = level === "ok" ? null : out ? "Sin stock" : crate !== null && gramsToCrates(grams, crate) < 0.05 ? "Queda poco" : crates;
  return { text, spoken: text ?? crates, out };
}

/** Packaged goods: the units only when there is less than a case, or no more than the minimum. */
function unitTileStock(stock: ShownStock, product: Product, today: string): TileStock {
  const said = (text: string, out = false): TileStock => ({ text, spoken: text, out });
  if (stock.kind === "unknown") return said(NO_STOCK_DATA);
  if (stock.kind === "counted") {
    if (countedOut(stock)) return said("Sin stock", true);
    return said(stock.quantity.amount <= 0 ? NO_STOCK_DATA : `${countedDay(stock.at, today)}: ${countedFigure(stock)}`);
  }
  const units = stock.quantity.amount;
  const level = unitLevel(units, product);
  const count = formatCount(units, UNIT_WORDS);
  if (level === "out") return said("Sin stock", true);
  return { text: level === "low" ? count : null, spoken: count, out: false };
}

/** On a tile just tapped: how many of it the ticket now holds. */
const addedCount = (count: number) => (
  <span className="num inline-flex size-10 items-center justify-center rounded-full bg-primary text-lg font-bold text-on-primary">{count}</span>
);

/** One product button. Memoised: a realtime stock change re-renders only the cards whose stock changed. */
const ProductCard = memo(function ProductCard({
  product,
  stockText,
  stockSpoken,
  out,
  flashing,
  held,
  onSelect,
}: {
  product: Product;
  /** Strings and a yes/no, so that the memo holds. */
  stockText: string | null;
  stockSpoken: string | null;
  out: boolean;
  flashing: boolean;
  /** Units of it on the ticket, while it flashes; 0 = a weighed product. */
  held: number;
  onSelect: (product: Product) => void;
}) {
  const byUnit = soldByUnit(product);
  const price = byUnit ? (product.unit_price ?? 0) : product.current_retail_price_per_kg;
  const offer = byUnit ? offerOf(product) : null;
  const offerText = offer ? offerSign(offer) : undefined;
  const priceText = byUnit ? `${formatEur(price)}/ud` : formatPricePerKg(price);
  // Without its picture (no network) the tile is drawn as one that never had any: the name large on its face.
  const [missing, setMissing] = useState<string | null>(null);
  const photo = NAME_BELOW_PHOTO && isSafeImageSrc(product.image_url) && product.image_url !== missing;
  // Read out in the order drawn (WCAG 2.5.3): a photo card starts at its price card, a card
  // without a photo at the name above it. Then the stock, and the crates where no line shows them.
  const drawn = photo
    ? [offerText ?? (product.is_promo ? "Oferta" : null), priceText, product.name]
    : [product.name, offerText ?? (product.is_promo ? "oferta" : null), priceText];
  return (
    <button
      type="button"
      data-initial={initialOf(product.name)}
      onClick={() => onSelect(product)}
      aria-label={[...drawn, stockSpoken].filter(Boolean).join(", ")}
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
        pricePerKg={byUnit ? undefined : price}
        unitPrice={byUnit ? price : undefined}
        offer={offerText}
        promo={product.is_promo}
        marker={flashing ? (held > 0 ? addedCount(held) : ADDED_MARKER) : undefined}
        soldOut={out}
        nameElsewhere={photo}
        onPhotoMissing={() => setMissing(product.image_url)}
        // Narrow phones and low windows: a little less picture, so the rows still fit.
        className="max-[24rem]:aspect-[3/2] low:aspect-[3/2] snug:aspect-[3/2]"
      />{" "}
      {/* One 32 px line under the picture: the name of a photo tile, and the stock when short. */}
      <span className="flex h-8 w-full items-center gap-2 px-2">
        {photo && (
          // The padding keeps the tails of g and p inside the clamped box.
          <span className={cn("cartel -my-px line-clamp-2 min-w-0 flex-1 py-px hyphens-auto wrap-break-word", NAME_UNDER_PHOTO, out && "text-ink-muted")}>{product.name}</span>
        )}
        {" "}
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
  units,
  notCurrent,
  today,
  shopId,
  flashProductId,
  flashUnits = 0,
  secondFrom,
  onSelect,
}: {
  products: readonly Product[];
  inventory: InventoryGrams;
  units: InventoryUnits;
  notCurrent: NotCurrentStock;
  /** The shop's day, for "ayer" (till clock). */
  today: string;
  shopId: ShopId;
  flashProductId: string | null;
  /** Units of the flashing product on the ticket; 0 = it is weighed. */
  flashUnits?: number;
  /** "Más vendidos" is two lists, each by name: the second starts at this product, under words that say so. */
  secondFrom?: string;
  onSelect: (product: Product) => void;
}) {
  const tillOn = useFeature("till", shopId);
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 pb-3 max-sm:grid-cols-2 max-sm:gap-2 low:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] low:gap-2 snug:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]">
      {products.map((p) => {
        const stock = !tillOn
          ? NO_STOCK
          : soldByUnit(p)
            ? unitTileStock(shownUnitsOf({ inventory, units, notCurrent }, shopId, p.id), p, today)
            : tileStock(shownStockOf({ inventory, units, notCurrent }, shopId, p.id), p.default_crate_weight_grams, today);
        const flashing = flashProductId === p.id;
        const card = <ProductCard key={p.id} product={p} stockText={stock.text} stockSpoken={stock.spoken} out={stock.out} flashing={flashing} held={flashing ? flashUnits : 0} onSelect={onSelect} />;
        if (p.id !== secondFrom) return card;
        return [
          <h2 key="second" className="col-span-full text-base font-semibold text-ink-muted">
            También se venden
          </h2>,
          card,
        ];
      })}
    </div>
  );
});
