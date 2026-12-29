"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { CategoryBracket } from "@/lib/contracts";
import { isOptimizableProductImage, isSafeImageSrc } from "@/lib/images";
import { formatPriceNumber } from "@/lib/money";
import { CategoryIcon } from "./CategoryIcon";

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
      /** Goods sold by unit: "1,50" beside "€/ud", instead of pricePerKg. */
      unitPrice?: number;
      /** "2 por 2,80 €": a yellow card headed with it. */
      offer?: string;
      /** A yellow price card headed OFERTA. */
      promo?: boolean;
      /** Bottom-right overlay (the till's "added" check). */
      marker?: ReactNode;
      /** The shop has none left: the whole face turns grey (the till still sells it). */
      soldOut?: boolean;
      /** The caller prints the name by the tile: the face must not repeat it. */
      nameElsewhere?: boolean;
      /** The picture did not come: the caller may leave the name to the face, as on a tile without a photo. */
      onPhotoMissing?: () => void;
    })
  | (TileBase & { size: "thumb" });

/**
 * The 4:3 product picture, identical on the till and on the owner's screens.
 * - With a loadable photo: the photo, with the price card bottom left.
 * - Without one (or when it fails to load): white, the product NAME in condensed type just above
 *   the price card, both on the same left edge.
 * - Sold out: grey photo, grey price card and muted name, seen from arm's length.
 * Purely visual (aria-hidden): the caller names the product (button aria-label or heading).
 */
export function ProductTile(props: ProductTileProps) {
  const { name, category, imageUrl, className } = props;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const photo = isSafeImageSrc(imageUrl) && imageUrl !== failedSrc ? imageUrl : null;
  const card = props.size === "card" ? props : null;
  const soldOut = card?.soldOut ?? false;

  return (
    <div aria-hidden className={cn("@container relative aspect-[4/3] w-full overflow-hidden", photo ? "bg-canvas" : "bg-surface", className)}>
      {photo && (
        <Image
          src={photo}
          alt=""
          fill
          sizes={IMAGE_SIZES[props.size]}
          unoptimized={!isOptimizableProductImage(photo)}
          onError={() => {
            setFailedSrc(photo);
            card?.onPhotoMissing?.();
          }}
          className={cn("object-cover", soldOut && "opacity-60 grayscale")}
        />
      )}
      {card ? (
        <CardFace name={name} hasPhoto={photo !== null} nameElsewhere={card.nameElsewhere ?? false} pricePerKg={card.pricePerKg} unitPrice={card.unitPrice} offer={card.offer} promo={card.promo ?? false} marker={card.marker} soldOut={soldOut} />
      ) : (
        !photo && <CategoryIcon category={category} className="absolute inset-0 m-auto size-8 text-ink-faint" />
      )}
    </div>
  );
}

/** The tile name, condensed 20/24; long names step down so they read whole on two lines. */
function nameSize(name: string): string {
  if (name.length > 37) return "text-base leading-5";
  if (name.length > 31) return "text-lg leading-6";
  return "text-xl leading-6";
}

function CardFace({
  name,
  hasPhoto,
  nameElsewhere,
  pricePerKg,
  unitPrice,
  offer,
  promo,
  marker,
  soldOut,
}: {
  name: string;
  hasPhoto: boolean;
  nameElsewhere: boolean;
  pricePerKg: number | undefined;
  unitPrice: number | undefined;
  offer: string | undefined;
  promo: boolean;
  marker: ReactNode;
  soldOut: boolean;
}) {
  const tagged = pricePerKg !== undefined || unitPrice !== undefined || promo;
  return (
    <>
      {hasPhoto && !NAME_BELOW_PHOTO && <p className="absolute inset-x-0 top-0 truncate bg-scrim px-2.5 py-1 text-base font-semibold text-white">{name}</p>}
      {/* One left edge: without a photo the name sits just above the price card. */}
      <div className="absolute inset-x-2 bottom-2 flex flex-col items-start gap-1">
        {!hasPhoto && !nameElsewhere && <p className={cn("cartel line-clamp-2 max-w-full hyphens-auto wrap-break-word", nameSize(name), soldOut && "text-ink-muted")} data-face-name>{name}</p>}
        {" "}
        {tagged && <PriceCard price={unitPrice ?? pricePerKg} per={unitPrice !== undefined ? "€/ud" : "€/kg"} offer={offer} promo={promo} soldOut={soldOut} />}
      </div>
      {/* Bottom right, clear of the name. */}
      {marker && <div className="absolute right-2 bottom-2">{marker}</div>}
    </>
  );
}

/** The price card, as on a crate in the shop: dark slate, yellow for an offer, grey when sold out. */
function PriceCard({ price, per, offer, promo, soldOut }: { price: number | undefined; per: "€/kg" | "€/ud"; offer: string | undefined; promo: boolean; soldOut: boolean }) {
  const yellow = promo || offer !== undefined;
  const colours = soldOut ? "bg-line text-ink-muted" : yellow ? "bg-cartel text-on-cartel" : "bg-pizarra text-white";
  return (
    <p className={cn("num grid grid-cols-[auto_auto] items-baseline gap-x-1 rounded-tag px-2.5 py-1", colours)}>
      {/* The spaces take no room in the grid: they keep the words apart for those reading the card's text. */}
      {offer !== undefined ? <span className="col-span-2 text-sm font-bold whitespace-nowrap">{offer}</span> : promo && <span className="col-span-2 text-sm font-bold tracking-wide">OFERTA</span>}{" "}
      {price !== undefined && (
        <>
          <span className={PRICE_FIGURE}>{formatPriceNumber(price)}</span>{" "}
          <span className={cn("text-sm font-semibold", !yellow && !soldOut && "text-tiza")}>{per}</span>
        </>
      )}
    </p>
  );
}
