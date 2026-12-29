import { buildDayClose, type DayCloseRaw } from "@/lib/day-close/build";
import type { DayCloseView } from "@/lib/day-close/types";
import type { ShopDay } from "@/lib/shop-day";
import { normalizeShops } from "@/lib/shops";

/**
 * One evening, for everything that tells it (A in Cierre; F, G, H and the orders after it): Monday
 * 28 December 2026. Tiendas 1 and 2 charge on the tablet, Tienda 3 sells on its scale and typed its
 * total. Change a figure here only with every screen that draws from it.
 */

export const EVENING_DAY = "2026-12-28";
export const EVENING_SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));

/** Per shop, in order. Money in euros, weights in grams. null: not recorded. */
export const EVENING = {
  revenue: [812.4, 745.1, 592.4],
  total: 2149.9,
  tickets: [80, 74, null],
  margin: [243.72, 223.53, null],
  cash: [357.01, 298.45, null],
  card: [369.1, 351.6, null],
  bizum: [86.29, 95.05, null],
  opening: [600_000, 503_662, 40_000],
  received: [200_000, 136_021, 20_000],
  transfer: [30_000, 25_000, -55_000],
  sold: [392_892, 263_933, null],
  waste: [3_285, 1_185, 2_845],
  closing: [433_823, 399_565, null],
  /** When each shop closed (F). */
  closedAt: ["21:04", "21:11", "21:40"],
  /** Counted minus expected, in cents (G). */
  drawer: [-35, 210, -740],
  /** Shop 3's counts done and asked for (H). */
  counts: { done: 6, of: 8 },
} as const;

const ORANGE = "00000000-0000-4000-8000-0000000000e1";

/** Shop 3's row as shop_day_sales() answers it once its total is typed. */
export function eveningShopDay(shop: 1 | 2 | 3, day: string = EVENING_DAY, over: Partial<ShopDay> = {}): ShopDay {
  const i = shop - 1;
  const scale = shop === 3;
  const margin = EVENING.margin[i];
  return {
    shop_id: shop, day, state: scale ? "total" : "detail", opening: "open", today: true, first_record: "2026-12-01", part_day: false,
    sells_on: scale ? "scale" : "till", revenue: EVENING.revenue[i], tickets: EVENING.tickets[i],
    booking_id: scale ? "00000000-0000-4000-8000-0000000000b3" : null, covers_from: scale ? day : null, covers_to: scale ? day : null,
    scale_unused: false, lines: scale ? 0 : 1, gross_margin_eur: margin, margin, cost_known_revenue: scale ? null : EVENING.revenue[i],
    lines_without_cost: 0, ...over,
  };
}

/** day_close() of the evening. */
export function eveningRaw(over: Partial<DayCloseRaw> = {}): DayCloseRaw {
  const tills = [1, 2] as const;
  const stock = ([1, 2, 3] as const).map((shop_id) => {
    const i = shop_id - 1;
    const sold = EVENING.sold[i] ?? 0;
    const transfer = EVENING.transfer[i];
    return {
      shop_id, product_id: ORANGE, opening_grams: EVENING.opening[i], received_grams: EVENING.received[i],
      transfer_in_grams: Math.max(0, transfer), transfer_out_grams: Math.max(0, -transfer), sold_grams: sold, waste_grams: EVENING.waste[i],
      closing_grams: EVENING.opening[i] + EVENING.received[i] + transfer - sold - EVENING.waste[i],
    };
  });
  return {
    days: [eveningShopDay(1), eveningShopDay(2), eveningShopDay(3)],
    typesTotals: [3],
    tillOff: [3],
    sales: tills.map((shop_id) => ({
      product_id: ORANGE, product_name: "Naranja", category_bracket: "Fruta", shop_id, grams_sold: EVENING.sold[shop_id - 1] ?? 0, revenue: EVENING.revenue[shop_id - 1],
      cost_eur: 0, gross_margin_eur: EVENING.margin[shop_id - 1] ?? 0, lines_without_cost: 0, cost_known_revenue: EVENING.revenue[shop_id - 1],
    })),
    daily: tills.map((shop_id) => ({
      shop_id, tickets: EVENING.tickets[shop_id - 1] ?? 0, line_items: 1, revenue: EVENING.revenue[shop_id - 1], avg_basket: 10, gross_margin_eur: EVENING.margin[shop_id - 1] ?? 0,
    })),
    costed: [],
    spoilage: [],
    price_mismatches: [],
    price_differences: [],
    payments: tills.flatMap((shop_id) => {
      const i = shop_id - 1;
      const paid = [["cash", EVENING.cash[i]], ["card", EVENING.card[i]], ["bizum", EVENING.bizum[i]]] as const;
      // The tickets of a shop, however they were paid.
      return paid.map(([payment_method, total], n) => ({ shop_id, payment_method, tickets: n === 0 ? (EVENING.tickets[i] ?? 0) : 0, total: total ?? 0 }));
    }),
    closures: [],
    closingDays: EVENING_SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: [0] })),
    currency: { shops: [{ shop_id: 3, gap_before: null, gap_on_day: true }], since: [1, 2, 3].map((shop_id) => ({ shop_id, product_id: ORANGE, day: "2026-12-01" })) },
    late_sales: [],
    stock,
    other_movements: [],
    received_records: stock.map((r) => ({ shop_id: r.shop_id, product_id: r.product_id, grams: r.received_grams })),
    transfer_records: stock.map((r) => ({ shop_id: r.shop_id, product_id: r.product_id, in_grams: r.transfer_in_grams, out_grams: r.transfer_out_grams })),
    unpublished: [],
    products: [{ id: ORANGE, name: "Naranja", category_bracket: "Fruta", default_crate_weight_grams: 15_000 }],
    ...over,
  };
}

/** Cierre of the evening, read at 21:50 the same day. */
export const eveningView = (over: Partial<DayCloseRaw> = {}, { openDay = true }: { openDay?: boolean } = {}): DayCloseView =>
  buildDayClose(EVENING_DAY, EVENING_SHOPS, eveningRaw(over), { openDay, now: new Date("2026-12-28T21:50:00+01:00") });
