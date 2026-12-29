import { Tag } from "lucide-react";
import type { TillScreen } from "../closing/closing-step";
import { PriceList } from "./PriceList";
import { usePriceCount } from "./usePriceList";

/** The prices to key into the shop's own scales, by hand. */
export const pricesDoor: TillScreen | null = { feature: "scale_price_list", label: "Precios nuevos", Icon: Tag, Screen: PriceList, useCount: usePriceCount };
