import { dayId } from "./scale-day";

/**
 * The public demo's "Añadir productos" for one evening of one shop: the day in, rows out. Invented figures; nothing
 * here has been tried with a scale. One day in seven (hasScaleProducts) of the shop on its scale has the lines of its
 * paper typed: there, these rows stand instead of scaleDay()'s, and the takings are what the lines add up to. One
 * product is charged `wasCents` a kilo where the facts say so: the price of before, which Cierre then names.
 *
 * To join it: in trade.ts, on such a day, give it what the day's tickets would have charged, one line per product
 * (`listCents` = what that comes to at the published price), and `opensAt` = 06:00 of the day. Load the rows with
 * triggers off and before stock_levels is filled. For "Tomate Daniela", "Naranja" and "Aguacate" use the codes of
 * price-list-day.ts (12, 15, 31), for the others their place in the alphabet from 101.
 *
 * For the guide: "A shop that sells on its own scale has a total in money and no sales per product, unless the
 * manager adds them. In Cierre, on that shop's evening, «Añadir productos» takes the lines of the scale's print-out
 * against the sums printed on the same paper, typed or pasted. With them the stock of that day falls to the gram
 * and the day counts product by product; where more than a tenth of the money has no known product, the lines are
 * kept and the day stays a total. A line charged at the price of before is named under «Por revisar». The demo has
 * them on one day in seven."
 */

export const SCALE_PRODUCT_COLUMNS = {
  scale_bookings: "id, shop_id, day_from, day_to, has_products, answers, made_at",
  scale_reports: "id, booking_id, scale_no, unused, printed_total, was_reset, printed_articles, printed_grams, printed_amount",
  scale_report_rows: "id, report_id, line_no, code, product_id, grams, units, amount, list_price_per_kg, list_line_total, cost_per_kg_snapshot, cost_per_unit_snapshot",
  scale_codes: "shop_id, code, product_id",
  inventory_ledger: "shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at, created_at",
} as const;

export type ScaleProductsDayRows = Record<keyof typeof SCALE_PRODUCT_COLUMNS, (string | number | boolean | null)[][]>;

/** One day in seven, by the number of the day. */
export const hasScaleProducts = (day: string): boolean => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000) % 7 === 0;

export interface SoldLine {
  productId: string;
  code: string;
  /** One of the two. */
  grams?: number;
  units?: number;
  cents: number;
  /** At the published price. */
  listCents: number;
  /** Weighed goods: the published price, €/kg in cents. */
  priceCents?: number;
  /** €/kg or € a unit, taxes included; null = not known. */
  cost: number | null;
}

export interface ScaleProductsDayFacts {
  shop: number;
  day: string;
  /** ISO time the lines were typed, after the shop shut. */
  at: string;
  /** ISO 06:00 of the day: the stock falls before anything counted that day. */
  opensAt: string;
  sold: readonly SoldLine[];
  /** One weighed line charged at the price of before, in cents a kilo. */
  old?: { productId: string; wasCents: number };
}

const eur = (cents: number): string => (cents / 100).toFixed(2);

export function scaleProductsDay({ shop, day, at, opensAt, sold, old }: ScaleProductsDayFacts): ScaleProductsDayRows {
  const booking = dayId(`${day} scale ${shop}`);
  const report = dayId(`${day} scale report ${shop}`);
  const rows: ScaleProductsDayRows = { scale_bookings: [], scale_reports: [], scale_report_rows: [], scale_codes: [], inventory_ledger: [] };
  let total = 0;
  let grams = 0;
  sold.forEach((line, i) => {
    const id = dayId(`${day} scale row ${shop} ${i}`);
    const weighed = line.units === undefined;
    const cents = weighed && old?.productId === line.productId ? Math.round(((line.grams ?? 0) * old.wasCents) / 1000) : line.cents;
    total += cents;
    grams += line.grams ?? 0;
    rows.scale_report_rows.push([
      id, report, i + 1, line.code, line.productId, line.grams ?? null, line.units ?? null, eur(cents),
      line.priceCents === undefined ? null : eur(line.priceCents), eur(line.listCents),
      weighed ? line.cost : null, weighed ? null : line.cost,
    ]);
    rows.scale_codes.push([shop, line.code, line.productId]);
    rows.inventory_ledger.push([shop, line.productId, weighed ? -(line.grams ?? 0) : null, weighed ? null : -(line.units ?? 0), "sale", id, "Balanza", opensAt, at]);
  });
  rows.scale_bookings.push([booking, shop, day, day, true, "{}", at]);
  rows.scale_reports.push([report, booking, 1, false, eur(total), true, sold.length, grams, eur(total)]);
  return rows;
}
