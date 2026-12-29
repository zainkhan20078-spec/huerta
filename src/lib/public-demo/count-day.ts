import { gramsOfQuarters } from "../closing/count-draft";
import { diceFor } from "./product-day";
import { dayId } from "./scale-day";

/**
 * The public demo's "Qué queda" for one evening of one shop: the day in, rows out. Invented figures. Counted by
 * quarter crates, within half a quarter crate of the record, one in five a quarter off; `odd` is counted "nada"
 * against what the record holds, and marked.
 *
 * To join it: ten days back in Tienda 3 with six products a night, eight in Tienda 1 and 2; one `odd` night in
 * Tienda 2 (Tomate Daniela, 40 kg on record). The record handed in is the stock at that hour, and the next day
 * starts from what was counted (trade.ts). The demo copies rows with triggers off, so stock_levels is filled
 * afterwards. The local seed can count the same way through private.post_count().
 *
 * For the guide: "At closing somebody taps how much is left of a few products that Huerta picks: nothing, a
 * quarter, a half, three quarters, one, one and a half or two crates, one tap each, or more or weighed kilos
 * under «Más». The count becomes the stock. The step never shows the record to the staff. The manager reads the
 * difference in Cierre, under «Recuento», to the gram, and can take a count back. Counting by crates is rounding:
 * up to a quarter crate is normal."
 */

export const COUNT_COLUMNS = {
  stock_counts: "id, event_id, shop_id, product_id, counted_at, closing_day, grams, quarters, doubtful, created_at",
  inventory_ledger: "shop_id, product_id, grams_delta, movement_type, reference_id, happened_at, created_at",
} as const;

export type CountDayRows = Record<keyof typeof COUNT_COLUMNS, (string | number | boolean | null)[][]>;

export interface CountDayFacts {
  shop: number;
  day: string;
  /** ISO time of the count. */
  at: string;
  /** What is counted that evening: the crate and what the record holds then, in grams. */
  products: readonly { id: string; crate: number; record: number }[];
  /** The product counted "nada" whatever the record says. */
  odd?: string;
}

export function countDay({ shop, day, at, products, odd }: CountDayFacts): CountDayRows {
  const dice = diceFor(`${day} count ${shop}`);
  const event = dayId(`${day} counts ${shop}`);
  const rows: CountDayRows = { stock_counts: [], inventory_ledger: [] };
  for (const { id, crate, record } of products) {
    const off = dice(5) === 0 ? (dice(2) === 0 ? -1 : 1) : 0;
    const quarters = id === odd ? 0 : Math.max(0, Math.round((Math.max(record, 0) * 4) / crate) + off);
    const grams = gramsOfQuarters(quarters, crate);
    const count = dayId(`${day} count ${shop} ${id}`);
    rows.stock_counts.push([count, event, shop, id, at, day, grams, quarters, id === odd, at]);
    if (grams !== record) rows.inventory_ledger.push([shop, id, grams - record, "count", count, at, at]);
  }
  return rows;
}
