import type { BuyingInputs, PurchaseOrder } from "@/lib/buying";
import { DEFAULT_CRATE_GRAMS, isCrateWeight } from "@/lib/crates";
import { alertThreshold } from "@/lib/forecast/advisor";
import type { Usual } from "@/lib/forecast/usual";
import { daysBetween, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
import { lineCents } from "./money";
import type { OrderState, OrderTotal, PurchaseRow, PurchaseView } from "./types";

/**
 * His order over the calculation: one place, so that the screen, the paper, the CSV and the 04:30
 * message always say the same number. What he wrote wins; every other figure is the calculated one.
 * Pure; runs in the browser too.
 */

/** A price older than this many days says its date. */
const OLD_PRICE_DAYS = 14;

export interface OrderData {
  order: PurchaseOrder;
  costs: BuyingInputs["costs"];
  /** Every product, also those off sale. */
  products: BuyingInputs["products"];
  /** Products of which goods have come in on the day bought for: their calculation is no news any more. */
  received: readonly string[];
  /** Product id -> the usual order worked out from what was bought, and the one he set by hand, both of the day's weekday. */
  usual?: Readonly<Record<string, Usual>>;
  byHand?: Readonly<Record<string, number>>;
}

/** "martes", "sábados" */
export function weekdaysOf(day: string): string {
  const name = WEEKDAY_NAMES_ES[weekdayOf(day)];
  return name.endsWith("s") ? name : `${name}s`;
}

export interface Switches {
  writing: boolean;
  money: boolean;
}

/** A product he can order although the advice has no figure for it. */
function withoutFigure(p: BuyingInputs["products"][number], view: PurchaseView): PurchaseRow {
  const weight = p.default_crate_weight_grams;
  return {
    source: "sales",
    id: p.id,
    name: p.name,
    category: p.category_bracket,
    unit: "g",
    crates: 0,
    needed: 0,
    crateSize: weight !== null && isCrateWeight(weight) ? weight : DEFAULT_CRATE_GRAMS,
    usualCrates: null,
    usualSource: null,
    deltaCrates: null,
    usualPart: 0,
    stock: 0,
    stillToSell: 0,
    stockByShop: view.shops.map(() => null),
    knownStock: 0,
    stockShown: "unknown",
    sold: 0,
    openDays: 0,
    average: 0,
    weekdayFactor: 1,
    fiestaMultiplier: 1,
    fiestaName: null,
    expected: 0,
    safetyBuffer: 1,
    buffered: 0,
    reasons: [],
    warnings: [],
    doubt: null,
    outOfStockDays: 0,
    unpublishedCrates: 0,
    alert: "none",
    bigChange: false,
    fiestaDate: null,
    reason: "",
    magnitude: 0,
  };
}

/** Packaged goods with a number of his that the calculation says nothing of: never delivered, without a minimum, or off sale. */
function packagedWithoutFigure(p: BuyingInputs["products"][number], view: PurchaseView): PurchaseRow {
  const why = !p.is_active ? "Está retirado de la venta" : p.min_units === null ? "No tiene mínimo: aquí no se calcula" : "Ninguna tienda que abra ese día lo tiene";
  return { ...withoutFigure(p, view), unit: "unit", crateSize: p.units_per_case ?? 1, kept: why, doubt: why };
}

/** "Lo de siempre, 4 de 4 martes" */
function usualBasis(day: string, byHand: number | undefined, usual: Usual | null): string {
  if (byHand !== undefined) return "Pedido habitual, puesto por ti";
  return usual ? `Pedido habitual, ${usual.bought} de ${usual.of} ${weekdaysOf(day)}` : "Pedido habitual";
}

/** `view`: the calculation (buildPurchase). `touched`: rows he has changed since the screen was loaded, so that none leaves it. */
export function applyOrder(view: PurchaseView, data: OrderData, { writing, money }: Switches, touched: ReadonlySet<string> = new Set()): PurchaseView {
  if (!writing && !money) return view;
  const lines = new Map((writing ? data.order.lines : []).map((l) => [l.product_id, l]));
  const costs = new Map(data.costs.map((c) => [c.product_id, c]));
  const products = new Map(data.products.map((p) => [p.id, p]));
  const received = new Set(data.received);
  const listed = new Set(view.rows.map((r) => r.id));
  const missing = writing && view.closed === null ? data.products.filter((p) => !listed.has(p.id)) : [];
  const added = missing.filter((p) => p.sold_by === "weight" && (p.is_active || lines.has(p.id))).map((p) => withoutFigure(p, view));
  // Packaged goods are on the list where a minimum asks for them (./packaged.ts), and wherever he has written a number: that one
  // is his, whatever the shop has by now. Not while they are switched off.
  const quiet = new Map(view.quiet?.map((r) => [r.id, r]));
  const his =
    view.quiet === undefined
      ? []
      : missing
          .filter((p) => p.sold_by === "unit" && ((lines.get(p.id)?.crates ?? null) !== null || touched.has(p.id)))
          .map((p): PurchaseRow => {
            const row = quiet.get(p.id);
            return row ? { ...row, doubt: row.kept ?? null } : packagedWithoutFigure(p, view);
          });
  // 0 is a figure too: the calculation knows what the shops have.
  const calculated = new Set([...listed, ...his.filter((r) => quiet.has(r.id)).map((r) => r.id)]);

  const rows = [...view.rows, ...added, ...his].map((row): PurchaseRow => {
    const line = lines.get(row.id);
    const figure = calculated.has(row.id) && !row.unsure ? row.crates : null;
    const mine = line?.crates ?? null;
    const crates = mine ?? figure ?? 0;
    const then = line?.calculated ?? null;
    const cost = costs.get(row.id);
    const price = cost && cost.true_cost > 0 ? cost.true_cost : null;
    const cents = lineCents(crates, row.unit === "unit" ? { units: products.get(row.id)?.units_per_case ?? null } : { grams: row.crateSize }, price);
    const usual = data.usual?.[row.id] ?? null;
    const byHand = writing ? data.byHand?.[row.id] : undefined;
    return {
      ...row,
      // With no sales anywhere the whole list is the usual order: each line says whose.
      reason: writing && view.gaps.nothingKnown && figure !== null ? usualBasis(view.day, byHand, usual) : row.reason,
      crates,
      deltaCrates: row.usualCrates === null ? null : crates - row.usualCrates,
      // A large change stays amber, except on his own numbers.
      bigChange: mine === null && row.bigChange,
      own: {
        calculated: figure,
        mine,
        calculatedThen: then,
        // What the app showed when he wrote it was not known: nothing can have moved away from it.
        marked: mine !== null && then !== null && figure !== null && figure !== mine && !received.has(row.id) && Math.abs(figure - then) >= alertThreshold(then),
        listed: (then ?? 0) > 0 || touched.has(row.id),
        lastBought: cost ? { day: cost.day, crates: cost.crates } : null,
        cents,
        costPerUnit: price,
        oldCostDay: price !== null && cost?.day && daysBetween(cost.day, view.today) > OLD_PRICE_DAYS ? cost.day : null,
        usual,
        byHand: byHand ?? null,
      },
    };
  });
  return { ...view, rows, order: stateOf(rows, data.order, { writing, money }) };
}

function totalOf(rows: readonly PurchaseRow[]): OrderTotal {
  const buy = rows.filter((r) => r.crates > 0);
  const priced = buy.filter((r) => r.own?.cents != null);
  const packaged = buy.filter((r) => r.unit === "unit").reduce((acc, r) => acc + r.crates, 0);
  return {
    crates: buy.reduce((acc, r) => acc + r.crates, 0) - packaged,
    ...(packaged > 0 && { packaged }),
    products: buy.length,
    cents: priced.reduce((acc, r) => acc + (r.own?.cents ?? 0), 0),
    priced: priced.length,
    unpriced: buy.length - priced.length,
  };
}

export function budgetOf(order: PurchaseOrder): OrderState["budget"] {
  if (order.budget_set) return order.budget === null ? { amount: null, from: "none" } : { amount: order.budget, from: "day" };
  return order.last_budget === null ? { amount: null, from: "unsaid" } : { amount: order.last_budget, from: "last", day: order.last_budget_day };
}

function stateOf(rows: readonly PurchaseRow[], order: PurchaseOrder, switches: Switches): OrderState {
  const own = rows.filter((r) => r.own?.mine != null);
  return {
    ...switches,
    updatedAt: order.updated_at,
    mine: own.filter((r) => r.crates > 0 || (r.own?.calculated ?? 0) > 0).length,
    allMine: own.length > 0 && rows.every((r) => r.own?.calculated === null || r.own?.mine !== null),
    marked: rows.filter((r) => r.own?.marked).map((r) => r.name),
    budget: budgetOf(order),
    total: totalOf(rows),
  };
}

export type OrderLine = { product_id: string; crates: number | null; calculated: number | null; written_at: string };

/**
 * The two keys that write many lines at once are dated by when he saw those figures (`seenAt`), not by
 * the tap: a number written on another device since this screen was read is not theirs to replace.
 */

/** "Dejar el pedido así": every figure that is not his yet, zeros included, so nothing appears on the list afterwards unmarked. */
export function keepLines(rows: readonly PurchaseRow[], seenAt: (productId: string) => string): OrderLine[] {
  return rows.flatMap((r) => (r.own && r.own.mine === null ? [{ product_id: r.id, crates: r.crates, calculated: r.own.calculated, written_at: seenAt(r.id) }] : []));
}

/** "Quitar mis cantidades": back to the calculation. */
export function removeLines(rows: readonly PurchaseRow[], seenAt: (productId: string) => string): OrderLine[] {
  return rows.flatMap((r) => (r.own && r.own.mine !== null ? [{ product_id: r.id, crates: null, calculated: r.own.calculated, written_at: seenAt(r.id) }] : []));
}
