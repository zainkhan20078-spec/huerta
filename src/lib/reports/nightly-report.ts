import { crateGramsOrNull } from "@/lib/crates";
import { addMarginBases, marginPercent, type MarginBase } from "@/lib/margin";
import { gramsToCrates, roundHalfUp, sumEur, toCents } from "@/lib/money";
import { shopLabel } from "@/lib/shops";
import type { Night } from "./night";
import type { NightlyInputs, NightlySalesRow, NightlySpoilageRow } from "./nightly-data";
import type { PriceMismatchRow } from "./price-mismatch";

/**
 * Nightly gram-by-gram closing report (spec §S5.2). Pure: the inputs are the Zod-parsed rows
 * of loadNightlyInputs (./nightly-data.ts); formatNightlyReport (./nightly-format.ts) turns
 * the result into the owner message.
 *
 * Gross margin € per shop is the §S7 figure (daily_shop_sales, rounded ONCE per day and
 * shop), not a sum of per-product rounded margins; the combined margin is the sum of the
 * per-shop margins shown above it. Margin % is computed over the revenue of lines WITH a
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
  tickets: number;
  line_items: number;
  avg_basket: number;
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
  combined: MarginFigures;
  /** Merma of the day per shop (shops without merma omitted; empty when there is none). */
  spoilage: SpoilageShopLine[];
  /** Lines charged at another price than the list price, per shop (empty when there is none). */
  price_mismatches: MismatchShopLine[];
  /** Shops whose sales are not known: their zeros above mean nothing. */
  unknown_shops: number[];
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

function avgBasket(revenue: number, tickets: number): number {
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

export function buildNightlyReport(inputs: NightlyInputs): NightlyReport {
  // Report shops: every known shop plus any shop id that only appears in sales (defensive).
  const shopMap = new Map<number, string>(inputs.shops.map((s) => [s.id, s.name]));
  for (const r of inputs.sales) if (!shopMap.has(r.shop_id)) shopMap.set(r.shop_id, shopLabel(r.shop_id));
  const shops = [...shopMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.id - b.id);

  const byProduct = new Map<string, NightlySalesRow[]>();
  for (const r of inputs.sales) {
    const list = byProduct.get(r.product_id) ?? [];
    list.push(r);
    byProduct.set(r.product_id, list);
  }

  const unknownStock = new Set((inputs.unknownStock ?? []).map((u) => `${u.shop_id}:${u.product_id}`));
  // A shop whose sales by product are not known is in no product block: nothing of its is "Sin vender".
  const unsaid = new Set((inputs.unknownShops ?? []).filter((id) => !inputs.sales.some((r) => r.shop_id === id)));
  const noStock = (shopId: number, productId: string) => unsaid.has(shopId) || unknownStock.has(`${shopId}:${productId}`);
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

  const dailyByShop = new Map(inputs.daily.map((d) => [d.shop_id, d]));
  const shop_totals: ShopReportLine[] = shops.map((s) => {
    const d = dailyByShop.get(s.id);
    const rows = inputs.sales.filter((r) => r.shop_id === s.id);
    // §S7: margin rounded once per (day, shop). The product-row sum is only a fallback for a
    // shop with sales rows but no daily_shop_sales row (the two reads raced a late sale).
    const margin = d ? d.gross_margin_eur : sumEur(rows.map((r) => r.gross_margin_eur));
    return { shop_id: s.id, shop_name: s.name, ...figures(rows, d?.tickets ?? 0, d?.line_items ?? 0, margin, shopMarginBase(inputs, s.id)) };
  });

  const tickets = shop_totals.reduce((acc, s) => acc + s.tickets, 0);
  const lineItems = shop_totals.reduce((acc, s) => acc + s.line_items, 0);
  const combinedMargin = sumEur(shop_totals.map((s) => s.gross_margin_eur));
  return {
    date: inputs.date,
    shops,
    products,
    shop_totals,
    combined: figures(inputs.sales, tickets, lineItems, combinedMargin, addMarginBases(shops.map((s) => shopMarginBase(inputs, s.id)))),
    spoilage: buildSpoilage(inputs.spoilage, shopMap),
    price_mismatches: buildMismatches(inputs.priceMismatches, shopMap),
    unknown_shops: [...(inputs.unknownShops ?? [])],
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
