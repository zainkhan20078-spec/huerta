import type { BuyingInputs } from "@/lib/buying";
import { formatCount, UNIT_WORDS } from "@/lib/money";
import { daysBetween, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

/**
 * Cases of packaged goods to buy, by each shop's minimum (IJ.md 2.7). Nothing is averaged: a shop at or below its minimum
 * gets cases until it is past it. Where nobody knows what a shop has, it says so and buys nothing for it. Pure.
 */

/** A count older than this says nothing. */
const STALE_DAYS = 14;
/** From this many opening days on, a count no longer shows how much is left. */
const OLD_COUNT_DAYS = 3;

export interface PackagedRow {
  id: string;
  name: string;
  unitsPerCase: number;
  cases: number;
  /** Why, shop by shop: "Tienda 1: quedan 5 uds, mínimo 6". */
  lines: string[];
  /** What would have to be counted first. */
  unknown: string[];
  /** Units by shop where the stock is current, else null; in the order of `shops`. */
  stockByShop: Array<number | null>;
  /** How many shops carry it: those with a stock that is unknown are told apart from those without the product. */
  carried: number;
}

const shortDay = (day: string) => `${WEEKDAY_NAMES_ES[weekdayOf(day)]} ${Number(day.slice(8, 10))}`;
const dayMonth = (day: string) => `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;
/** floor((minimum − stock) / case) + 1: one unit past the minimum, or more. A stock below zero counts as none. */
const casesFor = (stock: number, min: number, perCase: number) => Math.floor((min - Math.max(0, stock)) / perCase) + 1;

export type ReorderInputs = Pick<BuyingInputs, "day" | "opens" | "shops" | "waiting" | "products">;

/** `enough`: what has a minimum and is above it wherever it is known, with what each shop has. It is on no list, unless he wrote a number for it. */
export function packagedNeed(inputs: ReorderInputs, shops: ReadonlyArray<{ id: number; name: string }>): { rows: PackagedRow[]; enough: PackagedRow[]; noMinimum: number } {
  const rows: PackagedRow[] = [];
  const enough: PackagedRow[] = [];
  let noMinimum = 0;
  const collator = new Intl.Collator("es");
  for (const product of [...inputs.products].sort((a, b) => collator.compare(a.name, b.name))) {
    if (product.sold_by !== "unit" || !product.is_active || !product.units_per_case) continue;
    // Where he has set a minimum, goods that sell slowly are not forgotten: how long ago they last came says nothing (decision 99).
    const mine = inputs.shops.filter((s) => s.product_id === product.id && (product.min_units !== null || s.received_lately) && inputs.opens[String(s.shop_id)] !== false);
    if (mine.length === 0) continue;
    if (product.min_units === null) {
      noMinimum += 1;
      continue;
    }
    const min = product.min_units;
    const out: PackagedRow = { id: product.id, name: product.name, unitsPerCase: product.units_per_case, cases: 0, lines: [], unknown: [], stockByShop: shops.map(() => null), carried: mine.length };
    const above: string[] = [];
    for (const [i, shop] of shops.entries()) {
      const row = mine.find((r) => r.shop_id === shop.id);
      if (!row) continue;
      // What was left in the shop and waits for its price is there as well.
      const most = row.quantity + (inputs.waiting.find((w) => w.shop_id === shop.id && w.product_id === product.id)?.quantity ?? 0);
      const buy = (words: string) => {
        out.cases += casesFor(most, min, product.units_per_case!);
        out.lines.push(words);
      };
      const has = (words: string) => above.push(`${shop.name} ${words} ${formatCount(most, UNIT_WORDS)}`);
      if (row.basis === "current") {
        out.stockByShop[i] = row.quantity;
        if (most <= min) buy(`${shop.name}: ${most <= 0 ? "no queda" : `${most === 1 ? "queda" : "quedan"} ${formatCount(most, UNIT_WORDS)}`}, mínimo ${min}`);
      } else if (row.counted_day !== null && daysBetween(row.counted_day, inputs.day) > STALE_DAYS) {
        out.unknown.push(`${shop.name}, sin contar desde el ${dayMonth(row.counted_day)}`);
      } else if (most <= min) {
        buy(`${shop.name}: como mucho ${formatCount(Math.max(0, most), UNIT_WORDS)}${row.counted_day === null ? "" : `, contadas el ${shortDay(row.counted_day)}`}`);
      } else if (row.counted_day === null || (row.counted_days_ago ?? 0) >= OLD_COUNT_DAYS) {
        out.unknown.push(`Hace falta contar en ${shop.name}`);
      } else has("tiene como mucho");
      if (row.basis === "current" && most > min) has("tiene");
    }
    if (out.cases > 0 || out.unknown.length > 0) rows.push(out);
    else enough.push({ ...out, lines: [`${above.join(", ")}; el mínimo es ${min}`] });
  }
  return { rows, enough, noMinimum };
}
