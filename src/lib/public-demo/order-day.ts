import { diceFor } from "./product-day";

/**
 * The public demo's order against its budget: the market day in, rows out. Only a budget, and one that
 * depends on the date alone, so that every server shows the same. No lines of the owner's: what the app
 * calculated when he wrote them cannot be known here, and every such line would show as changed. The
 * figures are the calculation's until the visitor changes one. Invented money.
 *
 * For the integrator: load PURCHASE_ORDER_COLUMNS for the next day a shop opens, and append
 * save_purchase_order and set_usual_order at the end of VISITOR_RPCS.
 *
 * For the guide: "«Compra» says how many crates to buy and what they cost at the prices of the last
 * purchases, against a budget you can set. Tap a product and change its crates: that number is yours, it
 * stays on screen, on paper and in the 04:30 message, and the app only tells you when newer sales would
 * say otherwise. «Dejar el pedido así» makes every figure yours. At the market the whole row ticks and
 * the arrow opens the product; without signal the list goes on working and your changes are sent when
 * it returns."
 */

/**
 * Advice from the counts needs no rows of its own here: countDay() makes them. To show it, Tienda 3 sells on its
 * scale with ten days of counts and of deliveries (two counts of a product at least 7 opening days apart, the last
 * at most 3 opening days old), and one product with more counted than there could be.
 *
 * For the guide: "Where a shop charges on its own scale, «Compra» works out what leaves it from two closing counts
 * a week or more apart: what was there, plus what came in, less what is left. Such a figure says «Estimado» and by
 * how many days of counts; a product without counts keeps the shop's part of your usual order. Open the product to
 * see the sum and to take back a wrong count. A count that cannot be right is named at the top and at 04:30."
 */

export const PURCHASE_ORDER_COLUMNS = {
  purchase_orders: "market_day, budget, budget_set, budget_at",
} as const;

export type OrderDayRows = Record<keyof typeof PURCHASE_ORDER_COLUMNS, (string | number | boolean | null)[][]>;

/** `at`: when he said it, the evening before. Between 500 and 650 euros. */
export function orderDay({ marketDay, at }: { marketDay: string; at: string }): OrderDayRows {
  const dice = diceFor(`${marketDay} budget`);
  return { purchase_orders: [[marketDay, 500 + dice(16) * 10, true, at]] };
}
