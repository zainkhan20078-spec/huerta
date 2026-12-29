import type { FeatureKey } from "@/lib/features/registry";
import type { DayCloseView } from "../types";

/** One column of "Las tiendas" in Cierre. A shop is its index in DayCloseView.shops. */

export interface EveningCell {
  text: string;
  /** The shopkeeper has to do something about it. */
  warn?: boolean;
}

export interface EveningColumn {
  id: "closed" | "sales" | "drawer";
  head: string;
  /** Its switch: the column is left out while it is off in every shop. null: always there. */
  feature: FeatureKey | null;
  cell(view: DayCloseView, shop: number): EveningCell;
  /** The last line: these shops added up, and only these. Nothing to add: left out. */
  total?(view: DayCloseView, shops: readonly number[]): string;
  /** This column knows the shop to have closed: then the table is there while the day still runs. */
  hasClosed?(view: DayCloseView, shop: number): boolean;
}
