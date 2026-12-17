"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { PromoBadge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";
import type { CategoryBracket } from "@/lib/contracts";
import { isOptimizableProductImage, isSafeImageSrc } from "@/lib/images";
import { formatPricePerKg } from "@/lib/money";
import { CATEGORY_VISUAL, CategoryIcon } from "./CategoryIcon";

/** next/image `sizes`: till cards and the review card are at most ~260 px wide; thumbs are 5rem. */
const IMAGE_SIZES = { card: "(min-width: 640px) 260px, 50vw", thumb: "80px" } as const;

interface TileBase {
  name: string;
  category: CategoryBracket;
  /** products.image_url (or a draft's proposed crop). Unsafe or broken URLs get the tinted tile. */
  imageUrl: string | null;
  /** Outer shape only (rounded-*, border): the tile itself has none. */
  className?: string;
}

export type ProductTileProps =
  | (TileBase & {
      size: "card";
      /** Bottom band, e.g. "2,99 €/kg". Omit where the price is edited next to the tile. */
      pricePerKg?: number;
      /** Shows the OFERTA badge top-left. */
      promo?: boolean;
      /** Top-right overlay (e.g. the till's "added" check); replaces the category glyph. */
      marker?: ReactNode;
    })
  | (TileBase & { size: "thumb" });

/**
 * The 4:3 product picture, identical on the till and on the owner's screens.
 * - With a loadable photo: the photo, a dark scrim band with the name and the €/kg price.
 * - Without one (or when it fails to load): the category tint with the product NAME in
 *   large type, a small category glyph and a solid price band, so no tile reads as an
 *   empty placeholder.
 * Purely visual (aria-hidden): the caller names the product (button aria-label or heading).
 */
export function ProductTile(props: ProductTileProps) {
  const { name, category, imageUrl, className } = props;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const photo = isSafeImageSrc(imageUrl) && imageUrl !== failedSrc ? imageUrl : null;
  const visual = CATEGORY_VISUAL[category];

  return (
    <div aria-hidden className={cn("@container relative aspect-[4/3] w-full overflow-hidden", photo ? "bg-canvas" : visual.tint, className)}>
      {photo && (
        <Image
          src={photo}
          alt=""
          fill
          sizes={IMAGE_SIZES[props.size]}
          unoptimized={!isOptimizableProductImage(photo)}
          onError={() => setFailedSrc(photo)}
          className="object-cover"
        />
      )}
      {props.size === "card" ? (
        <CardOverlay name={name} category={category} hasPhoto={photo !== null} pricePerKg={props.pricePerKg} promo={props.promo ?? false} marker={props.marker} />
      ) : (
        !photo && <CategoryIcon category={category} className={cn("absolute inset-0 m-auto size-8", visual.ink)} />
      )}
    </div>
  );
}

function CardOverlay({
  name,
  category,
  hasPhoto,
  pricePerKg,
  promo,
  marker,
}: {
  name: string;
  category: CategoryBracket;
  hasPhoto: boolean;
  pricePerKg: number | undefined;
  promo: boolean;
  marker: ReactNode;
}) {
  const { ink } = CATEGORY_VISUAL[category];
  const showBand = hasPhoto || pricePerKg !== undefined;
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex min-h-0 flex-1 items-start justify-between gap-2 p-2.5">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          {promo && <PromoBadge />}
          {!hasPhoto && <p className={cn("line-clamp-2 text-lg font-semibold leading-tight wrap-break-word @[12rem]:text-2xl", ink)}>{name}</p>}
        </div>
        {marker ?? (!hasPhoto && <CategoryIcon category={category} className={cn("size-6 shrink-0 opacity-60", ink)} />)}
      </div>
      {showBand && (
        <div className={cn("px-3 py-1.5 text-white", hasPhoto ? "bg-scrim" : "bg-ink")}>
          {hasPhoto && <p className="truncate text-base font-semibold leading-tight">{name}</p>}
          {pricePerKg !== undefined && <p className="num text-xl font-bold leading-tight">{formatPricePerKg(pricePerKg)}</p>}
        </div>
      )}
    </div>
  );
}
