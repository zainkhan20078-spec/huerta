import { weekdayOf, addDays } from "../time";
import { type PackagedGoods } from "./packaged-goods";
import { diceFor, SLOTS } from "./product-day";

/**
 * The public demo's packaged goods, day by day, as a pure function of the week. On the week's first day of trade each shop gets
 * its cases; over the week it sells exactly as many units, so every week ends as it began and a day that is over stays as it
 * was. Every shop keeps a few more than its minimum, but one: Tienda 1 has no jar of beans left over, and sells half a case of
 * them as soon as it gets one, so that "Compra" always asks for a case there. Invented figures.
 */

export interface UnitTaken {
  day: string;
  /** Place in SLOTS. */
  slot: number;
}

/** The shop and the goods that are at or below their minimum. */
export const SHORT_SHOP = 1;
export const SHORT_GOODS = "Judías Demo 400 g";

/** What is left of them when a week ends. */
export const keptOver = (shop: number, goods: PackagedGoods): number => (shop === SHORT_SHOP && goods.name === SHORT_GOODS ? 0 : goods.minUnits + 3);

/** The days of trade of the week of `day`, Monday first. */
export function weekOfTrade(day: string, closed: (day: string) => boolean): string[] {
  const monday = addDays(day, -((weekdayOf(day) + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => !closed(d));
}

/** Each unit a shop sells in a week of trade: on which day and when. */
export function unitsTaken(week: readonly string[], shop: number, goods: PackagedGoods): UnitTaken[] {
  const dice = diceFor(`${week[0]} units ${shop} ${goods.name}`);
  const short = keptOver(shop, goods) === 0;
  return Array.from({ length: goods.cases * goods.unitsPerCase }, (_, i) =>
    short && i < goods.unitsPerCase / 2 ? { day: week[0], slot: 0 } : { day: week[dice(week.length)], slot: dice(SLOTS.length) },
  );
}

/** What a shop has of them on the morning of `day`, before its delivery. */
export function unitsAtStart(day: string, week: readonly string[], shop: number, goods: PackagedGoods): number {
  if (day <= week[0]) return keptOver(shop, goods);
  return keptOver(shop, goods) + goods.cases * goods.unitsPerCase - unitsTaken(week, shop, goods).filter((u) => u.day < day).length;
}
