import { buildDayClose, type DayCloseRaw } from "@/lib/day-close/build";
import type { ShopDay } from "@/lib/shop-day";
import { normalizeShops } from "@/lib/shops";

/** A day for the day-close tests: the rows day_close() answers with, and the view built from them. */

export const A = "00000000-0000-4000-8000-000000000001";
export const B = "00000000-0000-4000-8000-000000000002";

export const stock = (shop_id: number, product_id: string, over: Partial<DayCloseRaw["stock"][number]> = {}) => ({
  shop_id,
  product_id,
  opening_grams: 0,
  received_grams: 0,
  transfer_in_grams: 0,
  transfer_out_grams: 0,
  sold_grams: 0,
  waste_grams: 0,
  closing_grams: 0,
  ...over,
});

export const sale = (shop_id: number, product_id: string, grams: number, revenue: number, margin: number, over: Partial<DayCloseRaw["sales"][number]> = {}) => ({
  product_id,
  product_name: product_id === A ? "Limón" : "=Melón",
  category_bracket: "Fruta",
  shop_id,
  grams_sold: grams,
  revenue,
  cost_eur: 0,
  gross_margin_eur: margin,
  lines_without_cost: 0,
  cost_known_revenue: revenue,
  ...over,
});

/** A shop's day as shop_day_sales() answers it, for a shop on its scale whose total was typed. */
export const typedTotal = (shop_id: number, day: string, revenue: number | null, over: Partial<ShopDay> = {}): ShopDay => ({
  shop_id, day, state: "total", opening: "open", today: false, first_record: "2027-01-01", part_day: false, sells_on: "scale",
  revenue, tickets: null, booking_id: "00000000-0000-4000-8000-0000000000bb", covers_from: day, covers_to: day, scale_unused: false,
  lines: 0, gross_margin_eur: null, margin: null, cost_known_revenue: null, lines_without_cost: 0, ...over,
});

/** Two products: A sells in shops 1 and 2 with a known margin; B has no cost. */
export function raw(over: Partial<DayCloseRaw> = {}): DayCloseRaw {
  return {
    sales: [
      sale(1, A, 1_000, 2.0, 0.66),
      sale(2, A, 500, 1.0, 0.33),
      sale(1, B, 250, 1.0, 0, { lines_without_cost: 1, cost_known_revenue: 0 }),
    ],
    // Shop margins are rounded once per shop, so they need not equal the sum of the rows.
    daily: [
      { shop_id: 1, tickets: 2, line_items: 2, revenue: 3, avg_basket: 1.5, gross_margin_eur: 0.67 },
      { shop_id: 2, tickets: 1, line_items: 1, revenue: 1, avg_basket: 1, gross_margin_eur: 0.33 },
    ],
    // As a read that raced a late sale: margin % falls back to the rounded figures.
    costed: [],
    spoilage: [],
    price_mismatches: [],
    payments: [
      { shop_id: 1, payment_method: "cash", tickets: 2, total: 3 },
      { shop_id: 2, payment_method: "card", tickets: 1, total: 1 },
    ],
    closures: [],
    closingDays: [],
    price_differences: [],
    // Shops 3 and 7 had no sales on the day; their products arrived before it.
    currency: {
      shops: [
        { shop_id: 1, gap_before: null, gap_on_day: false },
        { shop_id: 2, gap_before: null, gap_on_day: false },
        { shop_id: 3, gap_before: null, gap_on_day: true },
        { shop_id: 7, gap_before: null, gap_on_day: true },
      ],
      since: [
        { shop_id: 7, product_id: A, day: "2027-01-01" },
        { shop_id: 3, product_id: A, day: "2027-01-01" },
        { shop_id: 3, product_id: B, day: "2027-01-01" },
      ],
    },
    late_sales: [],
    stock: [
      stock(1, A, { opening_grams: 5_000, sold_grams: 1_000, closing_grams: 4_000 }),
      stock(2, A, { opening_grams: 400, sold_grams: 500, closing_grams: -100 }),
      stock(1, B, { opening_grams: 250, sold_grams: 250, closing_grams: 0 }),
    ],
    other_movements: [],
    received_records: [],
    transfer_records: [],
    unpublished: [],
    products: [
      { id: A, name: "Limón", category_bracket: "Fruta", default_crate_weight_grams: 10_000 },
      { id: B, name: "=Melón", category_bracket: "Hortaliza", default_crate_weight_grams: 8_000 },
    ],
    ...over,
  };
}

export const view = (over: Partial<DayCloseRaw> = {}) => buildDayClose("2027-02-01", normalizeShops([{ id: 1, name: "Delicias" }]), raw(over));
