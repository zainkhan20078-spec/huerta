import { crateGramsOrNull } from "@/lib/crates";
import { addMarginBases, marginPercent, type MarginBase } from "@/lib/margin";
import { gramsToCrates, roundHalfUp, sumEur, toCents } from "@/lib/money";
import { shopLabel } from "@/lib/shops";
import type { ShopDay } from "@/lib/shop-day";
import type { Night } from "./night";
import type { NightlyInputs, NightlySalesRow, NightlySpoilageRow } from "./nightly-data";
import type { PriceMismatchRow } from "./price-mismatch";

/**
 * Nightly gram-by-gram closing report (spec §S5.2). Pure: the inputs are the Zod-parsed rows
 * of loadNightlyInputs (./nightly-data.ts); formatNightlyReport (./nightly-format.ts) turns
 * the result into the owner message.
 *
 * A shop's money, tickets and margin are its row of shop_day_sales (tickets and scale together),
 * the one Resumen, Cierre and the first lines of the message have. Its margin is rounded ONCE
 * per day and shop, not a sum of per-product rounded margins; the combined margin is the sum of
 * the per-shop margins shown above it. Margin % is computed over the revenue of lines WITH a
 * known cost only (cost_known_revenue); lines without a cost snapshot are counted and
 * reported, never silently treated as 0 cost.
 */

/** A shop of the report: the 3 configured shops, plus any other id that appears in the sales. */
export interface ShopInfo {
  id: number;
  name: string;
}

export interface MarginFigures {
  grams_sold: number;
  revenue: number;
  /** Revenue of the lines whose cost is known (denominator of margin_percent). */
  cost_known_revenue: number;
  gross_margin_eur: number;
  /** One decimal; null when no line had a known cost. */
  margin_percent: number | null;
  lines_without_cost: number;
  /** null: a scale does not say how many. */
  tickets: number | null;
  line_items: number;
  avg_basket: number | null;
}

export interface ProductReportLine {
  product_id: string;
  product_name: string;
  category_bracket: string;
  /** One entry per report shop (same order as NightlyReport.shops), zeros included. */
  by_shop: Array<{ shop_id: number; grams_sold: number; revenue: number; units_sold?: number }>;
  /** Set for a product sold by unit, whose grams are 0. */
  total_units?: number;
  total_grams: number;
  total_revenue: number;
  /** Unsold stock of the shops whose stock is known (negative balances count as 0); null: none is. */
  stock_grams: number | null;
  stock_crates: number | null;
  /** The shops `stock_grams` adds up. */
  stock_shops: number[];
}

export interface ShopReportLine extends MarginFigures {
  shop_id: number;
  shop_name: string;
  /** The day's money is known, by its products or only as a scale's total. */
  money_known: boolean;
  /** Money of the day that no product has: a scale's lines without one (above 0) or its discounts (below). */
  without_product: number;
}

export interface SpoilageShopLine {
  shop_id: number;
  shop_name: string;
  /** By product name. */
  items: Array<{ product_id: string; product_name: string; grams: number; units?: number }>;
  total_grams: number;
}

export interface MismatchShopLine {
  shop_id: number;
  shop_name: string;
  /** In the order of daily_price_mismatches (product name, prices). */
  items: PriceMismatchRow[];
}

export interface NightlyReport {
  date: string;
  shops: ShopInfo[];
  products: ProductReportLine[];
  shop_totals: ShopReportLine[];
  /** The shops whose sales by product are known. */
  combined: MarginFigures;
  /** The shops of which `combined` has the tickets. */
  ticket_shops: number[];
  /** Merma of the day per shop (shops without merma omitted; empty when there is none). */
  spoilage: SpoilageShopLine[];
  /** Lines charged at another price than the list price, per shop (empty when there is none). */
  price_mismatches: MismatchShopLine[];
  /** Shops whose sales by product are not known: of them only what `money_known` says. */
  unknown_shops: number[];
  /** Those of them that sell without a till. */
  no_till_shops: number[];
  /** Shops whose till was off for part of the day. */
  part_day_shops: number[];
  /** Where a shop closes with the tablet: every shop's evening, above the products. */
  night?: Night;
}

/** One decimal, rounded once from the unrounded base, as the message prints it. */
function printedPercent(base: MarginBase): number | null {
  const percent = marginPercent(base);
  return percent === null ? null : roundHalfUp(percent, 1);
}

/** The unrounded base of a shop's margin %: from daily_costed_sales, else from the rounded figures. */
export function shopMarginBase(inputs: Pick<NightlyInputs, "costed" | "daily" | "sales">, shopId: number): MarginBase {
  const costed = inputs.costed?.find((c) => c.shop_id === shopId);
  if (costed) return { margin: costed.margin, takingsCents: toCents(costed.cost_known_revenue) };
  const rows = inputs.sales.filter((r) => r.shop_id === shopId);
  const daily = inputs.daily.find((d) => d.shop_id === shopId);
  return {
    margin: daily ? daily.gross_margin_eur : sumEur(rows.map((r) => r.gross_margin_eur)),
    takingsCents: toCents(sumEur(rows.map((r) => r.cost_known_revenue))),
  };
}

function avgBasket(revenue: number, tickets: number | null): number | null {
  if (tickets === null) return null;
  if (tickets <= 0) return 0;
  return roundHalfUp(toCents(revenue) / tickets, 0) / 100;
}

/** `margin` comes from the caller: the §S7 per-shop figure, or the sum of those for the combined total. */
function figures(rows: readonly NightlySalesRow[], tickets: number, lineItems: number, margin: number, base: MarginBase): MarginFigures {
  const revenue = sumEur(rows.map((r) => r.revenue));
  const known = sumEur(rows.map((r) => r.cost_known_revenue));
  return {
    grams_sold: rows.reduce((acc, r) => acc + r.grams_sold, 0),
    revenue,
    cost_known_revenue: known,
    gross_margin_eur: margin,
    margin_percent: printedPercent(base),
    lines_without_cost: rows.reduce((acc, r) => acc + r.lines_without_cost, 0),
    tickets,
    line_items: lineItems,
    avg_basket: avgBasket(revenue, tickets),
  };
}

/** What a shop took by its row of shop_day_sales(). A shop that was shut took nothing. */
function dayFigures(d: ShopDay, rows: readonly NightlySalesRow[]): MarginFigures {
  const revenue = d.revenue ?? 0;
  const tickets = d.state === "closed" ? 0 : d.tickets;
  return {
    grams_sold: rows.reduce((acc, r) => acc + r.grams_sold, 0),
    revenue,
    cost_known_revenue: d.cost_known_revenue ?? 0,
    gross_margin_eur: d.gross_margin_eur ?? 0,
    margin_percent: printedPercent(marginBaseOf(d)),
    lines_without_cost: d.lines_without_cost,
    tickets,
    line_items: d.lines,
    avg_basket: avgBasket(revenue, tickets),
  };
}
const marginBaseOf = (d: ShopDay): MarginBase => ({ margin: d.margin ?? 0, takingsCents: toCents(d.cost_known_revenue ?? 0) });

export function buildNightlyReport(inputs: NightlyInputs): NightlyReport {
  // Report shops: every known shop plus any shop id that only appears in sales (defensive).
  const shopMap = new Map<number, string>(inputs.shops.map((s) => [s.id, s.name]));
  for (const r of inputs.sales) if (!shopMap.has(r.shop_id)) shopMap.set(r.shop_id, shopLabel(r.shop_id));
  const shops = [...shopMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.id - b.id);

  const notKnown = new Set(inputs.unknownShops);
  const salesOf = inputs.sales.filter((r) => !notKnown.has(r.shop_id));
  const byProduct = new Map<string, NightlySalesRow[]>();
  for (const r of salesOf) {
    const list = byProduct.get(r.product_id) ?? [];
    list.push(r);
    byProduct.set(r.product_id, list);
  }

  const unknownStock = new Set((inputs.unknownStock ?? []).map((u) => `${u.shop_id}:${u.product_id}`));
  // A shop whose sales by product are not known is in no product block: nothing of its is "Sin vender".
  const noStock = (shopId: number, productId: string) => notKnown.has(shopId) || unknownStock.has(`${shopId}:${productId}`);
  const stockByProduct = new Map<string, { grams: number; crateWeight: number | null }>();
  for (const inv of inputs.inventory) {
    const cur = stockByProduct.get(inv.product_id) ?? { grams: 0, crateWeight: null };
    if (!noStock(inv.shop_id, inv.product_id)) cur.grams += Math.max(0, inv.remaining_grams);
    cur.crateWeight = cur.crateWeight ?? crateGramsOrNull(inv.default_crate_weight_grams ?? 0);
    stockByProduct.set(inv.product_id, cur);
  }

  const products: ProductReportLine[] = [...byProduct.entries()].map(([productId, rows]) => {
    const stock = stockByProduct.get(productId);
    const counted = shops.filter((s) => !noStock(s.id, productId)).map((s) => s.id);
    const stockGrams = counted.length === 0 ? null : (stock?.grams ?? 0);
    const by_shop = shops.map((s) => {
      const shopRows = rows.filter((r) => r.shop_id === s.id);
      const units = shopRows.reduce((acc, r) => acc + (r.units_sold ?? 0), 0);
      return { shop_id: s.id, grams_sold: shopRows.reduce((acc, r) => acc + r.grams_sold, 0), revenue: sumEur(shopRows.map((r) => r.revenue)), ...(rows.some((r) => r.units_sold !== undefined) && { units_sold: units }) };
    });
    return {
      product_id: productId,
      product_name: rows[0].product_name,
      category_bracket: rows[0].category_bracket,
      by_shop,
      total_grams: by_shop.reduce((acc, s) => acc + s.grams_sold, 0),
      total_revenue: sumEur(by_shop.map((s) => s.revenue)),
      stock_grams: stockGrams,
      stock_crates: stockGrams !== null && stock?.crateWeight ? gramsToCrates(stockGrams, stock.crateWeight) : null,
      stock_shops: counted,
      ...(rows.some((r) => r.units_sold !== undefined) && { total_units: by_shop.reduce((acc, s) => acc + (s.units_sold ?? 0), 0) }),
    };
  });
  products.sort((a, b) => toCents(b.total_revenue) - toCents(a.total_revenue) || a.product_name.localeCompare(b.product_name, "es"));

  const days = new Map(inputs.days?.map((d) => [d.shop_id, d]));
  const dailyByShop = new Map(inputs.daily.map((d) => [d.shop_id, d]));
  const shop_totals: ShopReportLine[] = shops.map((s) => {
    const rows = salesOf.filter((r) => r.shop_id === s.id);
    const day = days.get(s.id);
    if (day) {
      const known = !notKnown.has(s.id);
      const listed = sumEur(rows.map((r) => r.revenue));
      return {
        shop_id: s.id,
        shop_name: s.name,
        ...dayFigures(day, rows),
        // "Nothing sold so far" is a figure while the day runs. Where the message says that nobody knows the shop's sales, it is none.
        money_known: day.state === "closed" || (day.revenue !== null && (known || day.state !== "not_yet")),
        without_product: known ? (toCents(day.revenue ?? 0) - toCents(listed)) / 100 : 0,
      };
    }
    const d = dailyByShop.get(s.id);
    // §S7: margin rounded once per (day, shop). The product-row sum is only a fallback for a
    // shop with sales rows but no daily_shop_sales row (the two reads raced a late sale).
    const margin = d ? d.gross_margin_eur : sumEur(rows.map((r) => r.gross_margin_eur));
    return { shop_id: s.id, shop_name: s.name, ...figures(rows, d?.tickets ?? 0, d?.line_items ?? 0, margin, shopMarginBase(inputs, s.id)), money_known: !notKnown.has(s.id), without_product: 0 };
  });

  const counted = shop_totals.filter((s) => !notKnown.has(s.shop_id));
  const ticketed = counted.filter((s) => s.tickets !== null);
  const tickets = counted.length > 0 && ticketed.length === 0 ? null : ticketed.reduce((acc, s) => acc + (s.tickets ?? 0), 0);
  const baseOf = (id: number) => {
    const d = days.get(id);
    return d ? marginBaseOf(d) : shopMarginBase(inputs, id);
  };
  return {
    date: inputs.date,
    shops,
    products,
    shop_totals,
    combined: {
      grams_sold: counted.reduce((acc, s) => acc + s.grams_sold, 0),
      revenue: sumEur(counted.map((s) => s.revenue)),
      cost_known_revenue: sumEur(counted.map((s) => s.cost_known_revenue)),
      gross_margin_eur: sumEur(counted.map((s) => s.gross_margin_eur)),
      margin_percent: printedPercent(addMarginBases(counted.map((s) => baseOf(s.shop_id)))),
      lines_without_cost: counted.reduce((acc, s) => acc + s.lines_without_cost, 0),
      tickets,
      line_items: counted.reduce((acc, s) => acc + s.line_items, 0),
      // Of the shops whose tickets are known, never their tickets under everybody's money.
      avg_basket: avgBasket(sumEur(ticketed.map((s) => s.revenue)), tickets),
    },
    ticket_shops: ticketed.map((s) => s.shop_id),
    spoilage: buildSpoilage(inputs.spoilage, shopMap),
    price_mismatches: buildMismatches(inputs.priceMismatches, shopMap),
    unknown_shops: [...(inputs.unknownShops ?? [])],
    no_till_shops: [...(inputs.noTillShops ?? inputs.unknownShops ?? [])],
    part_day_shops: [...(inputs.partDayShops ?? [])],
  };
}

function buildMismatches(rows: readonly PriceMismatchRow[], shopNames: ReadonlyMap<number, string>): MismatchShopLine[] {
  const ids = [...new Set(rows.map((r) => r.shop_id))].sort((a, b) => a - b);
  return ids.map((id) => ({ shop_id: id, shop_name: shopNames.get(id) ?? shopLabel(id), items: rows.filter((r) => r.shop_id === id) }));
}

type SpoilageItem = SpoilageShopLine["items"][number];

function buildSpoilage(rows: readonly NightlySpoilageRow[], shopNames: ReadonlyMap<number, string>): SpoilageShopLine[] {
  const byShop = new Map<number, Map<string, SpoilageItem>>();
  for (const r of rows) {
    if (r.grams <= 0 && (r.units ?? 0) <= 0) continue;
    const items = byShop.get(r.shop_id) ?? new Map<string, SpoilageItem>();
    const cur = items.get(r.product_id);
    if (cur) {
      cur.grams += r.grams;
      if (r.units !== undefined) cur.units = (cur.units ?? 0) + r.units;
    } else items.set(r.product_id, { product_id: r.product_id, product_name: r.product_name, grams: r.grams, ...(r.units !== undefined && { units: r.units }) });
    byShop.set(r.shop_id, items);
  }
  return [...byShop.entries()]
    .sort(([a], [b]) => a - b)
    .map(([shopId, items]) => {
      const list = [...items.values()].sort((a, b) => a.product_name.localeCompare(b.product_name, "es"));
      return {
        shop_id: shopId,
        shop_name: shopNames.get(shopId) ?? shopLabel(shopId),
        items: list,
        total_grams: list.reduce((acc, i) => acc + i.grams, 0),
      };
    });
}
