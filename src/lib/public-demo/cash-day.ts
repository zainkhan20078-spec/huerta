import { diceFor } from "./product-day";
import { dayId } from "./scale-day";

/**
 * The public demo's drawer for one evening of one shop: the day in, rows out. Invented figures. A supplier is
 * paid at 12:10; the count is at 21:00 and leaves 100,00 €. One shop a day, in turn, is short by 3 to 12 €,
 * the others fit or are over by up to 3 €. Tienda 2 is not counted twice a month; Tienda 3 never misses.
 * The version is dated at midday, so that whatever a visitor counts for that day stands over it.
 *
 * For the guide: "At closing the drawer is counted by notes and coins, or typed as one total. The till adds
 * the card and Bizum figures and shows the sum: what there should be, what there is, and the difference. A
 * figure nobody knows gives no verdict, never a zero. The manager reads one line per shop in Cierre and the
 * month behind it. Money paid out during the day is noted under Dinero."
 */

export const CASH_COLUMNS = {
  cash_movements: "id, shop_id, day, direction, reason, amount, occurred_at",
  cash_counts: "id, shop_id, day, counted_at, made_at, received_at, opening_float, card_total, bizum_total, typed_takings, counted, float_left, opening_filled, bizum_by_tickets",
} as const;

export type CashDayRows = Record<keyof typeof CASH_COLUMNS, (string | number | boolean | null)[][]>;

const FLOAT = 10_000;
const SUPPLIER = 6_000;

export interface CashDayFacts {
  shop: number;
  day: string;
  /** Cents the shop took that day, and of them by card and by Bizum. */
  takings: number;
  card: number;
  bizum: number;
  /** The shop's tickets or total of that day are not loaded: the count carries the takings. */
  typed?: boolean;
  /** Nobody typed the opening money: it is what the evening before left. */
  filled?: boolean;
  /** "Bizum: según los tickets": no figure is stored, the sum adds the tickets up. */
  byTickets?: boolean;
  /** Somebody first counted this much too little, in cents, saw "Faltan" and counted again: at `at` the drawer fits. */
  slip?: { cents: number; first: string; at: string };
  /** ISO times of the payment (12:10) and of the count (21:00). */
  noon: string;
  evening: string;
}

/** Whole days since 1 January 2026: whose turn it is to be short. */
const dayNo = (day: string) => Math.round((Date.parse(day) - Date.parse("2026-01-01")) / 86_400_000);

export const shortByTurn = (shop: number, day: string): boolean => dayNo(day) % 3 === shop - 1;

/** Two days of the month, the same all month. */
export function missed(shop: number, day: string): boolean {
  if (shop !== 2) return false;
  const dice = diceFor(`${day.slice(0, 7)} uncounted ${shop}`);
  const first = 2 + dice(12);
  return [first, first + 9].includes(Number(day.slice(8, 10)));
}

export function cashDay({ shop, day, takings, card, bizum, typed, filled = false, byTickets = false, slip, noon, evening }: CashDayFacts): CashDayRows {
  const paid = [dayId(`${day} supplier ${shop}`), shop, day, "out", "supplier", SUPPLIER / 100, noon];
  if (missed(shop, day)) return { cash_movements: [paid], cash_counts: [] };
  const dice = diceFor(`${day} drawer ${shop}`);
  const off = slip ? 0 : shortByTurn(shop, day) ? -(300 + 5 * dice(181)) : 5 * dice(61);
  const counted = Math.max(0, FLOAT + takings - card - bizum - SUPPLIER + off);
  const version = (name: string, cash: number, made: string, received: string) => [dayId(`${day} ${name} ${shop}`), shop, day, evening, made, received, filled ? null : FLOAT / 100, card / 100, byTickets ? null : bizum / 100, typed ? takings / 100 : null, cash / 100, FLOAT / 100, filled, byTickets];
  return {
    cash_movements: [paid],
    cash_counts: slip ? [version("count", counted - slip.cents, slip.first, evening), version("count again", counted, slip.at, slip.at)] : [version("count", counted, evening, evening)],
  };
}
