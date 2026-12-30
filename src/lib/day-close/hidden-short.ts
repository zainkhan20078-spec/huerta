import { hiddenReason, hiddenShortage } from "@/lib/closing/drawer-history";
import { typedSentence, typedToTell } from "@/lib/closing/typed-figures";
import type { CashDay } from "@/lib/closing/types";
import type { ReviewItem } from "./review";

const NOT_ALIKE = { card: "la tarjeta no coincide con los tickets", bizum: "el Bizum no coincide con los tickets", opening: "el dinero para abrir no es el que quedó" } as const;

/** In "Por revisar", after those: a card or Bizum total that the shop's own tickets do not have, or another opening money than was left. One a shop. */
export function typedFigureItems(shops: readonly { name: string }[], drawers: readonly (CashDay | null)[]): ReviewItem[] {
  return shops.flatMap(({ name }, i): ReviewItem[] => {
    const drawer = drawers[i];
    const typed = drawer ? typedToTell(drawer) : null;
    if (typed === null) return [];
    const title = typed.parts.map((p) => NOT_ALIKE[p.what]).join(", y ");
    return [
      { kind: "typed_figure", tone: "warn", title: `${name}: ${title}`, reason: typedSentence(typed), amount: { cents: typed.sum }, productId: null, shopIndex: i, goesTo: null },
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
