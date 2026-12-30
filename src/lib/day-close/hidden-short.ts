import { hiddenReason, hiddenShortage } from "@/lib/closing/drawer-history";
import { typedDifference, typedSentence } from "@/lib/closing/typed-figures";
import type { CashDay } from "@/lib/closing/types";
import type { ReviewItem } from "./review";

const NOT_ALIKE = { card: "la tarjeta no coincide con los tickets", bizum: "el Bizum no coincide con los tickets", both: "la tarjeta y el Bizum no coinciden con los tickets" } as const;

/** In "Por revisar", after those: a card or Bizum total that the shop's own tickets do not have. One a shop. */
export function typedFigureItems(shops: readonly { name: string }[], drawers: readonly (CashDay | null)[]): ReviewItem[] {
  return shops.flatMap(({ name }, i): ReviewItem[] => {
    const drawer = drawers[i];
    const typed = drawer ? typedDifference(drawer) : null;
    if (typed === null || typed.waiting) return [];
    const what = typed.parts.length > 1 ? "both" : typed.parts[0].what;
    return [
      { kind: "typed_figure", tone: "warn", title: `${name}: ${NOT_ALIKE[what]}`, reason: typedSentence(typed), amount: { cents: typed.parts.reduce((sum, p) => sum + p.typed - p.tickets, 0) }, productId: null, shopIndex: i, goesTo: null },
    ];
  });
}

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
