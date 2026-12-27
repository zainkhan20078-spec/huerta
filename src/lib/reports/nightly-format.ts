import { alignColumns, fmtCrates, fmtEur, fmtInt, fmtIsoDate, fmtKg, fmtPercent, plural, styleKit, type MessageStyle, type StyleKit } from "@/lib/bot/format";
import type { BotLocale } from "@/lib/env";
import { shopName } from "@/lib/shops";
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
  unsold: string;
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
    unsold: "Sin vender",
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
    unsold: "Unsold",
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
    const rows = s.items.map((i) => [i.product_name, fmtKg(i.grams, locale)]);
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
  const combinedLabel = L.combined(report.shops.length);
  const parts: string[] = [k.bold(L.title(fmtIsoDate(report.date)))];

  if (report.products.length === 0) {
    parts.push(k.text(L.noSales), ...spoilageParts(report, locale, k));
    return parts.join("\n\n");
  }

  parts.push(k.bold(L.products));
  for (const p of report.products) {
    const rows: string[][] = p.by_shop.map((s) => [shopName(report.shops, s.shop_id), fmtKg(s.grams_sold, locale), fmtEur(s.revenue, locale)]);
    rows.push([combinedLabel, fmtKg(p.total_grams, locale), fmtEur(p.total_revenue, locale)]);
    rows.push([L.unsold, fmtKg(p.stock_grams, locale), p.stock_crates === null ? "—" : `${fmtCrates(p.stock_crates, locale)} ${L.cratesUnit}`]);
    parts.push(`${k.bold(p.product_name)}\n${k.mono(alignColumns(rows, ["left", "right", "right"]))}`);
  }

  parts.push(k.bold(L.byShop));
  for (const s of report.shop_totals) {
    let block = `${k.bold(s.shop_name)}\n${k.mono(marginBlock(s, locale, false))}`;
    if (s.lines_without_cost > 0) block += `\n${k.italic(L.linesWithoutCost(s.lines_without_cost))}`;
    parts.push(block);
  }

  let combined = `${k.bold(combinedLabel)}\n${k.mono(marginBlock(report.combined, locale, true))}`;
  if (report.combined.lines_without_cost > 0) combined += `\n${k.italic(L.linesWithoutCost(report.combined.lines_without_cost))}`;
  parts.push(combined, ...spoilageParts(report, locale, k), ...mismatchParts(report, locale, k));

  return parts.join("\n\n");
}
