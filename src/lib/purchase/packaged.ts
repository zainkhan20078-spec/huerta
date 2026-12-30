import type { BuyingInputs } from "@/lib/buying";
import { packagedNeed, type PackagedRow } from "./reorder";
import type { PurchaseRow, PurchaseView } from "./types";

/** Packaged goods as rows of the buying screen, so that the order, its money, the paper, the CSV and the message hold them too. */

function rowOf(p: PackagedRow): PurchaseRow {
  const known = p.stockByShop.filter((s) => s !== null).length;
  const stock = p.stockByShop.reduce<number>((sum, s) => sum + Math.max(0, s ?? 0), 0);
  return {
    source: "sales",
    id: p.id,
    name: p.name,
    category: "Envasados",
    unit: "unit",
    crates: p.cases,
    needed: p.cases * p.unitsPerCase,
    crateSize: p.unitsPerCase,
    usualCrates: null,
    usualSource: null,
    deltaCrates: null,
    usualPart: 0,
    stock,
    stillToSell: 0,
    stockByShop: p.stockByShop,
    knownStock: stock,
    stockShown: known === 0 ? "unknown" : known < p.carried ? "partial" : "full",
    sold: 0,
    openDays: 0,
    average: 0,
    weekdayFactor: 1,
    fiestaMultiplier: 1,
    fiestaName: null,
    expected: 0,
    safetyBuffer: 1,
    buffered: 0,
    reasons: p.lines,
    warnings: [],
    doubt: p.unknown.length > 0 ? p.unknown.join(". ") : null,
    outOfStockDays: 0,
    unpublishedCrates: 0,
    alert: "none",
    bigChange: false,
    fiestaDate: null,
    reason: p.lines.join(". "),
    magnitude: 0,
    // On the list although nothing can be said yet: somebody has to count.
    listed: true,
    ...(p.cases === 0 && { unsure: true }),
  };
}

export function withPackaged(view: PurchaseView, inputs: BuyingInputs): PurchaseView {
  if (view.closed !== null) return view;
  const { rows, enough, noMinimum } = packagedNeed(inputs, view.shops);
  // The calculation asks nothing for these. They come on the list only with a number of his (./order.ts), and say why.
  const quiet = enough.map((p): PurchaseRow => ({ ...rowOf({ ...p, lines: [] }), unsure: false, listed: false, kept: `Ya no hace falta por el mínimo: ${p.lines[0]}` }));
  return { ...view, rows: [...view.rows, ...rows.map(rowOf)], quiet, ...(noMinimum > 0 && { noMinimum }) };
}
