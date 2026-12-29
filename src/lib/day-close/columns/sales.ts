import { eur, figure, UNKNOWN } from "@/lib/admin/figures";
import type { EveningColumn } from "./column";

/** "Ventas, €": what each shop took, at the till or as the total of its scale. */
export const salesColumn: EveningColumn = {
  id: "sales",
  head: "Ventas, €",
  feature: null,
  cell: (view, shop) => {
    const s = view.summary.shops[shop];
    return { text: s.moneyKnown ? figure(s.revenueCents, eur) : UNKNOWN };
  },
  total: (view, shops) => figure(shops.reduce((acc, i) => acc + view.summary.shops[i].revenueCents, 0), eur),
};
