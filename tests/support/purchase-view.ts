import type { ForecastInputRow } from "@/lib/forecast/advisor";
import { buildPurchase, type PurchaseInputs } from "@/lib/purchase/build";
import type { PurchaseView } from "@/lib/purchase/types";
import { normalizeShops } from "@/lib/shops";
import { addDays } from "@/lib/time";

/** A day's order for the buying tests: the rows forecast_inputs() and stock_history() answer with, and the view built from them. */

export const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
export const GRAPE = "00000000-0000-4000-8000-0000000000a1";
export const APPLE = "00000000-0000-4000-8000-0000000000a2";
export const POTATO = "00000000-0000-4000-8000-0000000000a3";

/** Tuesday 29 December, two days before New Year's Eve. */
export const DAY = "2026-12-29";
export const EVENING = new Date("2026-12-28T20:58:00+01:00");

/** 10 kg a day over the 6 days the shops opened, 5 kg crates, nothing left, 3 crates on a normal Tuesday. */
export const forecastRow = (over: Partial<ForecastInputRow> = {}): ForecastInputRow => ({
  product_id: GRAPE,
  product_name: "Uva Blanca",
  category_bracket: "Fruta",
  default_crate_weight_grams: 5_000,
  grams_sold_7d: 60_000,
  open_days_7d: 6,
  current_stock_grams: 0,
  configured_baseline_crates: 3,
  historical_baseline_crates: null,
  ...over,
});

const event = (event_date: string, event_name: string, over: Partial<PurchaseInputs["calendar"][number]> = {}) => ({
  event_date,
  event_name,
  shops_closed: false,
  demand_multiplier: 1,
  affected_categories: [],
  affected_product_ids: [],
  ...over,
});

export const CHRISTMAS = [
  event("2026-12-25", "Navidad", { shops_closed: true }),
  event("2026-12-31", "Nochevieja", { demand_multiplier: 1.3, affected_categories: ["Fruta"] }),
  event("2026-12-31", "Nochevieja – uvas", { demand_multiplier: 3.5, affected_product_ids: [GRAPE] }),
  event("2027-01-01", "Año Nuevo", { shops_closed: true }),
];

/** Every shop had plenty: none runs out in the days averaged. */
export const OPENING = [1, 2, 3].map((shop_id) => ({ shop_id, product_id: GRAPE, grams: 50_000 }));

/** Sales of every shop on each day before `day`, so none is missing. */
export function historyDays(day: string, shopIds: readonly number[] = [1, 2, 3]): PurchaseInputs["history"]["days"] {
  return Array.from({ length: 7 }, (_, i) => addDays(day, -1 - i)).flatMap((d) => shopIds.map((shop_id) => ({ shop_id, product_id: GRAPE, day: d, net_grams: 0, sold_grams: 100 })));
}

export function inputs(over: Partial<PurchaseInputs> = {}): PurchaseInputs {
  const day = over.day ?? DAY;
  const calendar = over.calendar ?? CHRISTMAS;
  return {
    day,
    now: EVENING,
    shops: SHOPS,
    forecast: { rows: [forecastRow()], events: calendar },
    openToday: null,
    history: { current: [], opening: OPENING, days: historyDays(day), unpublished: [] },
    currency: { shops: [], since: [] },
    calendar,
    closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: [] })),
    ...over,
  };
}

export const purchaseView = (over: Partial<PurchaseInputs> = {}): PurchaseView => buildPurchase(inputs(over));
