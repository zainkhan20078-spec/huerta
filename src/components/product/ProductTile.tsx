"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { CategoryBracket } from "@/lib/contracts";
import { isOptimizableProductImage, isSafeImageSrc } from "@/lib/images";
import { formatPriceNumber } from "@/lib/money";
import { CATEGORY_VISUAL, CategoryIcon } from "./CategoryIcon";

/**
 * Owner decision 3 (spec §S4/§S6 put the name and the price together on a scrim): the name goes
 * under the photo and the price card stands alone on it. false draws the name back on top of
 * the photo, and ProductGrid stops repeating it below.
 */
export const NAME_BELOW_PHOTO = true;

/** Owner decision 2 (spec §S6 asked for bold 20 px): 30 px condensed. For 20 px: "text-xl font-bold leading-tight". */
const PRICE_FIGURE = "cartel text-3xl leading-none";

/** next/image `sizes`: till cards and the review card are at most ~260 px wide; thumbs are 5rem. */
const IMAGE_SIZES = { card: "(min-width: 640px) 260px, 50vw", thumb: "80px" } as const;

interface TileBase {
  name: string;
  category: CategoryBracket;
  /** products.image_url (or a draft's proposed crop). Unsafe or broken URLs get the photo-less tile. */
  imageUrl: string | null;
  /** Outer shape only (rounded-*, border): the tile itself has none. */
  className?: string;
}

export type ProductTileProps =
  | (TileBase & {
      size: "card";
      /** The price card, e.g. "2,99" beside "€/kg". Omit where the price is edited next to the tile. */
      pricePerKg?: number;
      /** A yellow price card headed OFERTA. */
      promo?: boolean;
      /** Top-right overlay (the till's "added" check). */
      marker?: ReactNode;
      /** The shop has none left: the photo turns grey. */
      soldOut?: boolean;
    })
  | (TileBase & { size: "thumb" });

/**
 * The 4:3 product picture, identical on the till and on the owner's screens.
 * - With a loadable photo: the photo, with the price card bottom left.
 * - Without one (or when it fails to load): white, a strip in the category colour, the product
 *   NAME in large condensed type and the same price card. Most tiles look like this until photos
 *   are published, so it must read well on its own.
 * Purely visual (aria-hidden): the caller names the product (button aria-label or heading).
 */
export function ProductTile(props: ProductTileProps) {
  const { name, category, imageUrl, className } = props;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const photo = isSafeImageSrc(imageUrl) && imageUrl !== failedSrc ? imageUrl : null;
  const card = props.size === "card" ? props : null;

  return (
    <div aria-hidden className={cn("@container relative aspect-[4/3] w-full overflow-hidden", photo ? "bg-canvas" : "bg-surface", className)}>
      {photo && (
        <Image
          src={photo}
          alt=""
          fill
          sizes={IMAGE_SIZES[props.size]}
          unoptimized={!isOptimizableProductImage(photo)}
          onError={() => setFailedSrc(photo)}
          className={cn("object-cover", card?.soldOut && "opacity-60 grayscale")}
        />
      )}
      {!photo && <span className={cn("absolute inset-x-0 top-0 h-1.5", CATEGORY_VISUAL[category].strip)} />}
      {card ? (
        <CardFace name={name} hasPhoto={photo !== null} pricePerKg={card.pricePerKg} promo={card.promo ?? false} marker={card.marker} />
      ) : (
        !photo && <CategoryIcon category={category} className="absolute inset-0 m-auto size-8 text-ink-faint" />
      )}
    </div>
  );
}

function CardFace({ name, hasPhoto, pricePerKg, promo, marker }: { name: string; hasPhoto: boolean; pricePerKg: number | undefined; promo: boolean; marker: ReactNode }) {
  const tagged = pricePerKg !== undefined || promo;
  return (
    <>
      {!hasPhoto && (
        // The name sits in the space above the price card (taller when it says OFERTA).
        <div className={cn("absolute inset-x-0 top-1.5 flex items-center justify-center px-2 text-center", !tagged ? "bottom-0" : promo ? "bottom-16" : "bottom-12")}>
          <p className="cartel line-clamp-2 text-3xl leading-none hyphens-auto wrap-break-word @max-[11rem]:text-2xl @max-[11rem]:leading-none">{name}</p>
        </div>
      )}
      {hasPhoto && !NAME_BELOW_PHOTO && <p className="absolute inset-x-0 top-0 truncate bg-scrim px-2.5 py-1 text-base font-semibold text-white">{name}</p>}
      {marker && <div className="absolute top-3 right-2">{marker}</div>}
      {tagged && <PriceCard pricePerKg={pricePerKg} promo={promo} />}
    </>
  );
}

/** The price card, as on a crate in the shop: dark slate, or yellow for an offer. */
function PriceCard({ pricePerKg, promo }: { pricePerKg: number | undefined; promo: boolean }) {
  return (
    <p className={cn("num absolute bottom-2 left-2 grid grid-cols-[auto_auto] items-baseline gap-x-1 rounded-tag px-2.5 py-1", promo ? "bg-cartel text-on-cartel" : "bg-pizarra text-white")}>
      {promo && <span className="col-span-2 text-sm font-bold tracking-wide">OFERTA</span>}
      {pricePerKg !== undefined && (
        <>
          <span className={PRICE_FIGURE}>{formatPriceNumber(pricePerKg)}</span>
          <span className={cn("text-sm font-semibold", !promo && "text-tiza")}>€/kg</span>
        </>
      )}
    </p>
  );
}
