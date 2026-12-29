import { alignColumns, fmtCrates, fmtEur, fmtInt, fmtIsoDate, fmtKg, fmtPercent, plural, styleKit, type MessageStyle, type StyleKit } from "@/lib/bot/format";
import type { BotLocale } from "@/lib/env";
import { shopName } from "@/lib/shops";
import { nightHead } from "./night-format";
import type { MarginFigures, NightlyReport } from "./nightly-report";

/**
 * The closing report as the owner's 21:30 message (spec §S5.2), in Spanish (default) or
 * English: per product (grams and € per shop, unsold stock), per shop (revenue, margin,
 * tickets), the combined totals, the day's merma and, when there are any, the lines charged
 * at another price than the list price. Numbers sit in monospaced blocks so the columns line
 * up on a phone.
 */

interface NightlyLabels {
  title: (dateLabel: string) => string;
  combined: (shopCount: number) => string;
  /** The total of some shops only: "Total Tienda 1 y Tienda 2". */
  combinedOf: (names: string) => string;
  unsold: string;
  /** A shop whose sales are not known, in its block and on a day with nothing to list. */
  unknownShop: string;
  unknownShopLine: (name: string) => string;
  noSalesIn: (names: string) => string;
  /** The same block where the lines above have the shop's money. */
  unknownProducts: string;
  partDay: string;
  revenue: string;
  margin: string;
  marginPct: string;
  tickets: string;
  avgBasket: string;
  sold: string;
  byShop: string;
  products: string;
  cratesUnit: string;
  noSales: string;
  linesWithoutCost: (n: number) => string;
  marginUnknown: string;
  /** Header of the per-shop spoilage (merma) section. */
  spoilage: string;
  /** Header of the price mismatch section, and the word before the list price. */
  priceMismatches: string;
  listPrice: string;
}

const NIGHTLY_LABELS: Record<BotLocale, NightlyLabels> = {
  es: {
    title: (d) => `Cierre ${d}`,
    combined: (n) => `Total ${n} tiendas`,
    combinedOf: (names) => `Total ${names}`,
    unsold: "Sin vender",
    unknownShop: "Sin caja: no se sabe lo que vendió.",
    unknownShopLine: (name) => `${name}: sin caja, no se sabe lo que vendió.`,
    noSalesIn: (names) => `${names}: sin ventas hoy.`,
    unknownProducts: "Sin datos de ventas por producto.",
    partDay: "La caja estuvo apagada parte del día: faltan ventas.",
    revenue: "Ventas",
    margin: "Margen bruto",
    marginPct: "Margen %",
    tickets: "Tickets",
    avgBasket: "Ticket medio",
    sold: "Vendido",
    byShop: "Por tienda",
    products: "Por producto",
    cratesUnit: "cajas",
    noSales: "Sin ventas hoy.",
    linesWithoutCost: (n) => `${n} ${plural(n, "línea", "líneas")} sin coste (fuera del margen)`,
    marginUnknown: "s/d",
    spoilage: "Merma",
    priceMismatches: "Precios distintos a la lista (€/kg)",
    listPrice: "lista",
  },
  en: {
    title: (d) => `Closing report ${d}`,
    combined: (n) => `${n}-shop total`,
    combinedOf: (names) => `${names} total`,
    unsold: "Unsold",
    unknownShop: "No till: its sales are unknown.",
    unknownShopLine: (name) => `${name}: no till, its sales are unknown.`,
    noSalesIn: (names) => `${names}: no sales today.`,
    unknownProducts: "No sales by product.",
    partDay: "The till was off for part of the day: sales are missing.",
    revenue: "Revenue",
    margin: "Gross margin",
    marginPct: "Margin %",
    tickets: "Tickets",
    avgBasket: "Avg. basket",
    sold: "Sold",
    byShop: "By shop",
    products: "By product",
    cratesUnit: "crates",
    noSales: "No sales today.",
    linesWithoutCost: (n) => `${n} ${plural(n, "line", "lines")} without cost (excluded from margin)`,
    marginUnknown: "n/a",
    spoilage: "Spoilage",
    priceMismatches: "Sold at another price than listed (€/kg)",
    listPrice: "list",
  },
};

export interface FormatOptions {
  locale: BotLocale;
  style: MessageStyle;
}

function marginBlock(f: MarginFigures, locale: BotLocale, withGrams: boolean): string[] {
  const L = NIGHTLY_LABELS[locale];
  const rows: string[][] = [
    [L.revenue, fmtEur(f.revenue, locale)],
    [L.margin, fmtEur(f.gross_margin_eur, locale)],
    [L.marginPct, f.margin_percent === null ? L.marginUnknown : fmtPercent(f.margin_percent, locale)],
    [L.tickets, fmtInt(f.tickets, locale)],
    [L.avgBasket, fmtEur(f.avg_basket, locale)],
  ];
  if (withGrams) rows.push([L.sold, fmtKg(f.grams_sold, locale)]);
  return alignColumns(rows, ["left", "right"]);
}

/** "Merma" section: one block per shop with merma (product + kg); nothing when there is none. */
function spoilageParts(report: NightlyReport, locale: BotLocale, k: StyleKit): string[] {
  if (report.spoilage.length === 0) return [];
  const parts = [k.bold(NIGHTLY_LABELS[locale].spoilage)];
  for (const s of report.spoilage) {
    const rows = s.items.map((i) => [i.product_name, i.units === undefined ? fmtKg(i.grams, locale) : `${fmtInt(i.units, locale)} ${locale === "es" ? (i.units === 1 ? "ud" : "uds") : i.units === 1 ? "unit" : "units"}`]);
    parts.push(`${k.bold(s.shop_name)}\n${k.mono(alignColumns(rows, ["left", "right"]))}`);
  }
  return parts;
}

/** Per shop: product, sold price, list price, number of lines; nothing when every price matched. */
function mismatchParts(report: NightlyReport, locale: BotLocale, k: StyleKit): string[] {
  if (report.price_mismatches.length === 0) return [];
  const L = NIGHTLY_LABELS[locale];
  const parts = [k.bold(L.priceMismatches)];
  for (const s of report.price_mismatches) {
    const rows = s.items.map((i) => [
      i.product_name,
      fmtEur(i.sold_price_per_kg, locale),
      `${L.listPrice} ${fmtEur(i.list_price_per_kg, locale)}`,
      `×${fmtInt(i.lines, locale)}`,
    ]);
    parts.push(`${k.bold(s.shop_name)}\n${k.mono(alignColumns(rows, ["left", "right", "right", "right"]))}`);
  }
  return parts;
}

export function formatNightlyReport(report: NightlyReport, { locale, style }: FormatOptions): string {
  const k = styleKit(style);
  const L = NIGHTLY_LABELS[locale];
  const list = (ids: readonly number[]) => new Intl.ListFormat(locale, { type: "conjunction" }).format(ids.map((id) => shopName(report.shops, id)));
  const unknown = new Set(report.unknown_shops);
  const known = report.shops.map((s) => s.id).filter((id) => !unknown.has(id));
  const combinedLabel = unknown.size === 0 ? L.combined(report.shops.length) : L.combinedOf(list(known));
  const parts: string[] = [k.bold(L.title(fmtIsoDate(report.date)))];
  const { night } = report;
  if (night) {
    parts.push(...nightHead(night, { locale, style }));
    if (night.silent) return parts.join("\n\n");
  }

  if (report.products.length === 0) {
    // The lines above have said it.
    if (night) return [...parts, ...spoilageParts(report, locale, k)].join("\n\n");
    if (unknown.size === 0) parts.push(k.text(L.noSales));
    else {
      if (known.length > 0) parts.push(k.text(L.noSalesIn(list(known))));
      parts.push(...report.unknown_shops.map((id) => k.text(L.unknownShopLine(shopName(report.shops, id)))));
    }
    parts.push(...spoilageParts(report, locale, k));
    return parts.join("\n\n");
  }

  parts.push(k.bold(L.products));
  for (const p of report.products) {
    // A shop without sales by product is in no product block: "Por tienda" says it below.
    // Goods sold by unit are said in units; the stock of the view is in grams, so there is no "unsold" line for them.
    const byUnit = p.total_units !== undefined;
    const units = (n: number) => `${fmtInt(n, locale)} ${locale === "es" ? (n === 1 ? "ud" : "uds") : n === 1 ? "unit" : "units"}`;
    const rows: string[][] = p.by_shop.filter((s) => !unknown.has(s.shop_id)).map((s) => [shopName(report.shops, s.shop_id), byUnit ? units(s.units_sold ?? 0) : fmtKg(s.grams_sold, locale), fmtEur(s.revenue, locale)]);
    if (known.length > 0) rows.push([combinedLabel, byUnit ? units(p.total_units ?? 0) : fmtKg(p.total_grams, locale), fmtEur(p.total_revenue, locale)]);
    if (!byUnit) rows.push(
      p.stock_grams === null
        ? [L.unsold, L.marginUnknown, ""]
        : [
            p.stock_shops.length === report.shops.length ? L.unsold : `${L.unsold} (${list(p.stock_shops)})`,
            fmtKg(p.stock_grams, locale),
            p.stock_crates === null ? "—" : `${fmtCrates(p.stock_crates, locale)} ${L.cratesUnit}`,
          ],
    );
    parts.push(`${k.bold(p.product_name)}\n${k.mono(alignColumns(rows, ["left", "right", "right"]))}`);
  }

  parts.push(k.bold(L.byShop));
  for (const s of report.shop_totals) {
    if (unknown.has(s.shop_id)) {
      parts.push(`${k.bold(s.shop_name)}\n${k.italic(night ? L.unknownProducts : L.unknownShop)}`);
      continue;
    }
    let block = `${k.bold(s.shop_name)}\n${k.mono(marginBlock(s, locale, false))}`;
    if (s.lines_without_cost > 0) block += `\n${k.italic(L.linesWithoutCost(s.lines_without_cost))}`;
    if (report.part_day_shops.includes(s.shop_id)) block += `\n${k.italic(L.partDay)}`;
    parts.push(block);
  }

  if (known.length > 0) {
    let combined = `${k.bold(combinedLabel)}\n${k.mono(marginBlock(report.combined, locale, true))}`;
    if (report.combined.lines_without_cost > 0) combined += `\n${k.italic(L.linesWithoutCost(report.combined.lines_without_cost))}`;
    parts.push(combined);
  }
  parts.push(...spoilageParts(report, locale, k), ...mismatchParts(report, locale, k));

  return parts.join("\n\n");
}
