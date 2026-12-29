import { addDays } from "../time";
import { CASH_COLUMNS, cashDay } from "./cash-day";
import { orderDay } from "./order-day";
import { PRICE_LIST_COLUMNS, priceListDay } from "./price-list-day";
import { diceFor, type DemoEvent } from "./product-day";
import { SCALE_COLUMNS, scaleDay } from "./scale-day";
import { isClosed, madridTime, SCALE_SHOP, type DayTakings } from "./trade";

/**
 * The evenings behind the public demo's shop: each drawer counted, each shop closed, and the total typed
 * where the shop sells on its own scale. An evening is written when the app's next day begins, at 06:00:
 * until then it is the visitor's to close. Invented figures.
 */

export const EVENING_COLUMNS = {
  ...SCALE_COLUMNS,
  ...CASH_COLUMNS,
  shop_closings: "shop_id, day, finished_at, finish_received_at",
  ...PRICE_LIST_COLUMNS,
  scale_prices_set: "event_id, shop_id, product_id, set_at, price_per_kg",
  purchase_orders: "market_day, budget, budget_set, budget_at, updated_at",
} as const;
export type EveningTable = keyof typeof EVENING_COLUMNS;
export type EveningRows = Record<EveningTable, (string | number | boolean | null)[][]>;

export const emptyEvenings = (): EveningRows => ({
  scale_bookings: [],
  scale_reports: [],
  cash_movements: [],
  cash_counts: [],
  shop_closings: [],
  scale_codes: [],
  product_prices: [],
  scale_prices_set: [],
  purchase_orders: [],
});

/** When the evening of `day` is over for the app (lib/closing/closing-day.ts). */
export const eveningDueAt = (day: string): number => madridTime(addDays(day, 1), 6 * 60);

/** The night nobody typed the total: the last opening day at least four days before `current`. */
export function forgottenNight(events: readonly DemoEvent[], current: string): string {
  let day = addDays(current, -4);
  while (isClosed(events, day)) day = addDays(day, -1);
  return day;
}

const iso = (day: string, hour: number, minute: number): string => new Date(madridTime(day, hour * 60 + minute)).toISOString();

/**
 * One day's drawers. `typed`: the demo has no sales of that day, so the count carries the takings. `first`: no
 * evening before it, so the opening money was typed; after that it is what was left.
 */
function drawers(rows: EveningRows, day: string, takings: readonly DayTakings[], typed: boolean, first = false): void {
  for (const { shop, cents, card, bizum } of takings) {
    const byTickets = !typed && shop !== SCALE_SHOP;
    const made = cashDay({ shop, day, takings: cents, card, bizum, typed, filled: !first, byTickets, noon: iso(day, 12, 10), evening: iso(day, 21, 0) });
    rows.cash_movements.push(...made.cash_movements);
    rows.cash_counts.push(...made.cash_counts);
  }
}

/** The evening of a day of trade. `forgotten`: forgottenNight(). */
export function eveningRows(day: string, takings: readonly DayTakings[], forgotten: string): EveningRows {
  const rows = emptyEvenings();
  drawers(rows, day, takings, false);
  for (const { shop, cents } of takings) {
    if (shop === SCALE_SHOP) {
      // That night the tablet was left as it was: no total, and nobody pressed "Terminar".
      if (day === forgotten) continue;
      const made = scaleDay({ shop, day, takings: cents, at: iso(day, 20, 50) });
      rows.scale_bookings.push(...made.scale_bookings);
      rows.scale_reports.push(...made.scale_reports);
    }
    const finished = iso(day, 21, 2 + diceFor(`${day} closed ${shop}`)(12));
    rows.shop_closings.push([shop, day, finished, finished]);
  }
  return rows;
}

/**
 * What was said before the history begins and this morning. Tienda 3 said on the first day that its scales had every
 * price, and two opening days ago again for the four that were published anew this morning (priceListDay), so
 * those are on "Precios nuevos". The order for the next opening day has a budget (orderDay).
 */
export function standingWords(
  products: ReadonlyArray<{ id: string; name: string; priceCents: number }>,
  { first, current, confirmed, marketDay }: { first: string; current: string; confirmed: string; marketDay: string },
): EveningRows {
  const rows = emptyEvenings();
  for (const { id, priceCents } of products) rows.scale_prices_set.push(["f3000000-0000-4000-8000-000000000001", SCALE_SHOP, id, iso(first, 9, 5), (priceCents / 100).toFixed(2)]);
  const list = priceListDay({ shop: SCALE_SHOP, confirmedAt: iso(confirmed, 9, 5), publishedAt: iso(current, 8, 30), products });
  rows.scale_codes.push(...list.scale_codes);
  rows.product_prices.push(...list.product_prices);
  rows.scale_prices_set.push(...list.scale_prices_set);
  const written = iso(addDays(current, -1), 21, 40);
  rows.purchase_orders.push(...orderDay({ marketDay, at: written }).purchase_orders.map((row) => [...row, written]));
  return rows;
}

/**
 * The drawers from the first of the month before `current` up to `first`, the first day of the demo's sales:
 * takings in the range of an ordinary day, typed into the count.
 */
export function earlierDrawers(events: readonly DemoEvent[], shops: ReadonlyArray<{ id: number }>, current: string, first: string): EveningRows {
  const rows = emptyEvenings();
  const month = addDays(`${current.slice(0, 7)}-01`, -1).slice(0, 7);
  let counted = false;
  for (let day = `${month}-01`; day < first; day = addDays(day, 1)) {
    if (isClosed(events, day)) continue;
    const takings = shops.map(({ id: shop }) => {
      const dice = diceFor(`${day} earlier ${shop}`);
      const cents = 65_000 + 5 * dice(6_000);
      return { shop, cents, card: Math.round(cents * 0.45) + dice(2_000), bizum: 1_500 + dice(2_000) };
    });
    drawers(rows, day, takings, true, !counted);
    counted = true;
  }
  return rows;
}
