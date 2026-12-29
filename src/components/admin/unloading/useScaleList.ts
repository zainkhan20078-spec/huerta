"use client";

import { useFeatures } from "@/lib/features/client";
import type { Shop } from "@/lib/shops";

/** A list to key prices in comes out where a shop sells on its own scale and has it switched on (K). */
export function useScaleList(shops: readonly Shop[]): boolean {
  const on = useFeatures();
  return shops.some((s) => !on("till", s.id) && on("scale_price_list", s.id));
}

/** The publish key and the dialog it opens: "en las 3 tiendas" would promise too much where somebody has to key the price in. */
export const publishTitle = (scaleList: boolean): string => (scaleList ? "Publicar precios" : "Publicar en las 3 tiendas");
