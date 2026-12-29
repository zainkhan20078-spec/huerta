import { hiddenReason, hiddenShortage } from "@/lib/closing/drawer-history";
import type { CashDay } from "@/lib/closing/types";
import type { ReviewItem } from "./review";

/** In "Por revisar", first of all: a shortage that was worked out and that the evening does not show any more (decision 98). One a shop. */
export function hiddenShortItems(shops: readonly { name: string }[], drawers: readonly (Pick<CashDay, "day" | "history"> | null)[]): ReviewItem[] {
  return shops.flatMap(({ name }, i): ReviewItem[] => {
    const drawer = drawers[i];
    const hidden = drawer ? hiddenShortage(drawer.history) : null;
    const reason = drawer ? hiddenReason(drawer.history, drawer.day) : null;
    if (hidden === null || reason === null) return [];
    return [{ kind: "hidden_short", tone: "warn", title: `${name}: antes faltaba dinero`, reason, amount: { cents: hidden.cents }, productId: null, shopIndex: i, goesTo: null }];
  });
}
