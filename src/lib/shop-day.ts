import { z } from "zod";
import { CategoryBracketSchema, SoldBySchema } from "@/lib/contracts";
import { sumEur } from "@/lib/money";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";

/**
 * What is known about one shop's day. Missing is never zero: a day without sales per product
 * is not a day with no sales, so it gets no figures and no verdict.
 *
 * The database decides it once, for till tickets and scale totals alike (rpc shop_day_sales and
 * product_day_sales). Every report reads those two and no other source of sales.
 */

export type ShopDayState =
  /** Sales recorded product by product (till tickets). */
  | "detail"
  /** Only the day's total (a shop selling on its scale): money, but no sales per product. */
  | "total"
  /** A holiday, a day the shop does not open or one the owner marked as not opened, with no sales. */
  | "closed"
  /** Today, with the till on: nothing sold yet. */
  | "not_yet"
  /** An opening day with no sales recorded: "sin datos de ventas". */
  | "missing";

export interface ShopDayFacts {
  /** Till tickets of the day; every line names its product. */
  tickets: number;
  /** A holiday of the calendar, a weekday the shop does not open, or a day marked "no abrió". */
  closed: boolean;
  /** The day is today and the shop records its sales with the till: no ticket yet is nothing sold. */
  running?: boolean;
  /** A day total was given without sales per product. Nothing records one yet. */
  totalOnly?: boolean;
}

export function shopDayState({ tickets, closed, totalOnly = false, running = false }: ShopDayFacts): ShopDayState {
  if (tickets > 0) return "detail";
  if (totalOnly) return "total";
  if (closed) return "closed";
  return running ? "not_yet" : "missing";
}

/** Whether the day's sales per product of a shop in this state are known. */
export function salesKnown(state: ShopDayState): boolean {
  return state === "detail" || state === "closed" || state === "not_yet";
}

/** One row of rpc shop_day_sales(p_from, p_to): every active shop, every day. */
export const ShopDaySchema = z.object({
  shop_id: DbInt,
  day: z.string(),
  state: z.enum(["detail", "total", "closed", "not_yet", "missing"]) satisfies z.ZodType<ShopDayState>,
  /** What the opening days say; "unset" = the owner has not said, so every day may be one. */
  opening: z.enum(["open", "closed", "holiday", "unset"]),
  /** The day is still running: a day still missing may yet get its total when the shop closes. */
  today: z.boolean(),
  /** The first day anything was recorded in this shop, null before it. An earlier day is not missing: Huerta was not there yet. */
  first_record: z.string().nullable(),
  /** The till was off for more than an hour of the day: whatever is recorded, sales are missing. */
  part_day: z.boolean(),
  sells_on: z.enum(["till", "scale"]),
  /** null = nobody knows, never 0 for a day without a record. 0 = known: nothing sold (yet), and then tickets and margin are 0 too. */
  revenue: DbNum.nullable(),
  /** null for a day of the scale: it does not say how many. */
  tickets: DbInt.nullable(),
  booking_id: DbId.nullable(),
  /** A typed total that covers more than one day stands on the last one. A day the shop was closed among them stays closed. */
  covers_from: z.string().nullable(),
  covers_to: z.string().nullable(),
  /** Every scale was answered "Hoy no se usó". */
  scale_unused: z.boolean(),
  lines: DbInt,
  /** Rounded to the cent, to show. */
  gross_margin_eur: DbNum.nullable(),
  /** The base of margin % (src/lib/margin.ts): the same margin unrounded, and the takings it is about. */
  margin: DbNum.nullable(),
  cost_known_revenue: DbNum.nullable(),
  lines_without_cost: DbInt,
});
export type ShopDay = z.infer<typeof ShopDaySchema>;
export const ShopDaysSchema = z.array(ShopDaySchema);

/** One row of rpc product_day_sales(p_day): what a shop sold of a product, at the till and on the scale. */
export const ProductDaySchema = z.object({
  product_id: DbId,
  product_name: z.string(),
  category_bracket: CategoryBracketSchema,
  sold_by: SoldBySchema,
  shop_id: DbInt,
  /** One of the two, by how the product is sold. */
  grams_sold: DbInt.nullable(),
  units_sold: DbInt.nullable(),
  revenue: DbNum,
  cost_eur: DbNum.nullable(),
  gross_margin_eur: DbNum.nullable(),
  lines_without_cost: DbInt,
  cost_known_revenue: DbNum.nullable(),
});
export type ProductDay = z.infer<typeof ProductDaySchema>;
export const ProductDaysSchema = z.array(ProductDaySchema);

/**
 * What to write beside or instead of a shop's figures; null when they speak for themselves.
 * `typesTotals`: "Ventas de la balanza" is on in the shop, so today's total comes when it closes.
 */
export function shopDayNote(day: Pick<ShopDay, "state" | "today" | "part_day">, typesTotals: boolean): string | null {
  switch (day.state) {
    case "detail":
      return day.part_day ? "faltan ventas: la caja estuvo apagada parte del día" : null;
    case "closed":
      return "cerrada";
    case "total":
      return "sin datos de ventas por producto";
    case "not_yet":
      return "sin ventas todavía";
    case "missing":
      return day.today && typesTotals ? "total al cerrar" : "sin datos de ventas";
  }
}

export interface ShopDaysTotal {
  /** null when no shop's money is known. */
  revenue: number | null;
  /**
   * Shops whose money is not in it, or not all of it: named unless the day that holds it is among those added up and has
   * it. A total typed for several days stands on the last one, so the others are missing on their own. A closed shop never is.
   */
  revenueWithout: number[];
  tickets: number | null;
  /** Shops whose tickets are not in it: the scale does not say how many. */
  ticketsWithout: number[];
  grossMargin: number | null;
  /** Shops whose margin is not in it. */
  marginWithout: number[];
}

/** Adds up shops of one day, or days of one shop, and says what the sum leaves out. */
export function totalShopDays(days: readonly ShopDay[]): ShopDaysTotal {
  const open = days.filter((d) => d.state !== "closed");
  const shops = (list: readonly ShopDay[]) => [...new Set(list.map((d) => d.shop_id))].sort((a, b) => a - b);
  const known = open.flatMap((d) => (d.revenue === null ? [] : [d.revenue]));
  const tickets = open.flatMap((d) => (d.tickets === null ? [] : [d.tickets]));
  const margins = open.flatMap((d) => (d.gross_margin_eur === null ? [] : [d.gross_margin_eur]));
  const hasItsMoney = (d: ShopDay) => open.some((other) => other.shop_id === d.shop_id && other.day === (d.covers_to ?? d.day) && other.revenue !== null);
  return {
    revenue: known.length === 0 ? null : sumEur(known),
    revenueWithout: shops(open.filter((d) => !hasItsMoney(d))),
    tickets: tickets.length === 0 ? null : tickets.reduce((sum, n) => sum + n, 0),
    ticketsWithout: shops(open.filter((d) => d.tickets === null)),
    grossMargin: margins.length === 0 ? null : sumEur(margins),
    marginWithout: shops(open.filter((d) => d.gross_margin_eur === null)),
  };
}
