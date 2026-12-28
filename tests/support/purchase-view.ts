import type { AdviceInputs } from "@/lib/forecast/advice";
import type { CalendarEventRow, ForecastProductRow } from "@/lib/forecast/advisor";
import { AVERAGED_DAYS, daysUpTo, lastWholeDay } from "@/lib/forecast/whole-days";
import { buildPurchase } from "@/lib/purchase/build";
import type { PurchaseView } from "@/lib/purchase/types";
import { normalizeShops } from "@/lib/shops";
import { madridToday } from "@/lib/time";

/** A day's order for the buying tests: the reads behind it (readAdvice), and the view built from them. */

export const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
export const GRAPE = "00000000-0000-4000-8000-0000000000a1";
export const APPLE = "00000000-0000-4000-8000-0000000000a2";
export const POTATO = "00000000-0000-4000-8000-0000000000a3";
/** Something else that every shop sells, so that its days have tickets. */
const OTHER = "00000000-0000-4000-8000-0000000000ff";

/** Tuesday 29 December, two days before New Year's Eve. */
export const DAY = "2026-12-29";
export const EVENING = new Date("2026-12-28T20:58:00+01:00");

/** What a test says of a product: sold in the 7 days averaged, and left. All of it in shop 1. */
export interface TestProduct extends ForecastProductRow {
  grams_sold_7d: number;
  current_stock_grams: number;
}

/** 10 kg a day over the 6 days the shops opened, 5 kg crates, nothing left, 3 crates on a normal Tuesday. */
export const forecastRow = (over: Partial<TestProduct> = {}): TestProduct => ({
  product_id: GRAPE,
  product_name: "Uva Blanca",
  category_bracket: "Fruta",
  default_crate_weight_grams: 5_000,
  grams_sold_7d: 60_000,
  current_stock_grams: 0,
  configured_baseline_crates: 3,
  historical_baseline_crates: null,
  ...over,
});

const event = (event_date: string, event_name: string, over: Partial<CalendarEventRow> = {}): CalendarEventRow => ({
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

type History = AdviceInputs["history"];

/** Every shop had plenty of everything: none runs out in the days averaged. */
export const plenty = (...products: string[]): History["opening"] => products.flatMap((product_id) => [1, 2, 3].map((shop_id) => ({ shop_id, product_id, grams: 5_000_000 })));

export const sale = (shop_id: number, product_id: string, day: string, grams: number): History["days"][number] => ({ shop_id, product_id, day, net_grams: -grams, sold_grams: grams });

/** The days averaged for the order of `day` read at `now` on which the shops opened. */
export const averagedDays = (day = DAY, now = EVENING, calendar: readonly CalendarEventRow[] = CHRISTMAS): string[] =>
  daysUpTo(lastWholeDay(day, now), AVERAGED_DAYS).filter((d) => !calendar.some((e) => e.event_date === d && e.shops_closed));

/** Tickets of something else in these shops on each day, so that none of the days is missing. */
export const tickets = (days: readonly string[], shopIds: readonly number[] = [1, 2, 3]): History["days"] => days.flatMap((day) => shopIds.map((shop_id) => sale(shop_id, OTHER, day, 100)));

export interface TestInputs extends Omit<Partial<AdviceInputs>, "products"> {
  products?: readonly TestProduct[];
}

export function inputs({ products = [forecastRow()], ...over }: TestInputs = {}): AdviceInputs {
  const { day = DAY, now = EVENING, calendar = CHRISTMAS } = over;
  const today = madridToday(now);
  const open = averagedDays(day, now, calendar);
  return {
    day,
    now,
    shops: SHOPS,
    products,
    calendar,
    history: {
      current: products.map((p) => ({ shop_id: 1, product_id: p.product_id, grams: p.current_stock_grams })),
      opening: plenty(...products.map((p) => p.product_id)),
      days: [
        ...tickets(open),
        // To the gram: the last day takes what does not divide.
        ...products.flatMap((p) => {
          const each = Math.floor(p.grams_sold_7d / open.length);
          return open.map((d, i) => sale(1, p.product_id, d, i < open.length - 1 ? each : p.grams_sold_7d - each * (open.length - 1)));
        }),
        // Today has sold all it was going to: a test that wants an afternoon brings its own history.
        ...(open.includes(today) ? [] : products.map((p) => sale(1, p.product_id, today, 1_000_000))),
      ],
      unpublished: [],
    },
    currency: { shops: [], since: [] },
    closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: [] })),
    notOpened: [],
    tillsOff: [],
    partDays: [],
    ...over,
  };
}

export const purchaseView = (over: TestInputs = {}): PurchaseView => buildPurchase(inputs(over));
