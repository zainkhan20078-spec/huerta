import { totalOf } from "@/lib/admin/shop-words";
import { closureReason } from "@/lib/calendar-names";
import { NOT_OPENED_NAME, WEEKLY_CLOSURE_NAME } from "@/lib/closing-days";
import type { FeatureKey } from "@/lib/features/registry";
import { bookedLater, shopDayLine } from "@/lib/shop-day";
import { addDays } from "@/lib/time";
import { closedColumn, nobodyClosed } from "./columns/closed";
import type { EveningCell, EveningColumn } from "./columns/column";
import { drawerColumn } from "./columns/drawer";
import { salesColumn } from "./columns/sales";
import type { DayCloseShop, DayCloseView } from "./types";
import { isQuietClosedDay } from "./words";

/**
 * "Las tiendas": one row per shop, with the words that say what its figures do not and the keys
 * that put a day right. A column is a file of ./columns; a feature fills its own and nothing here
 * changes. Plain data: built on the server, drawn by ShopEvenings.
 */

const COLUMNS: ReadonlyArray<EveningColumn | null> = [closedColumn, salesColumn, drawerColumn];

/** How far back a total can still be typed. */
export const TOTAL_DAYS_BACK = 30;

export interface EveningRow {
  shopId: number;
  name: string;
  /** One per column. */
  cells: EveningCell[];
  /** Under the name; null for a normal day. */
  line: string | null;
  warn: boolean;
  /** The owner may say the shop did not open that day. */
  notOpened: boolean;
  /** Where the total that is missing is typed. */
  totalHref: string | null;
}

export interface EveningTable {
  day: string;
  heads: string[];
  rows: EveningRow[];
  /** "Total", or "Total 1 y 2": every column adds the shops named. */
  total: { label: string; cells: string[] } | null;
  /** Under the table. */
  note: string | null;
}

function closedBecause({ closure }: DayCloseShop): string | null {
  if (closure === null || closure === NOT_OPENED_NAME) return null;
  return closure === WEEKLY_CLOSURE_NAME ? "descanso semanal" : closureReason(closure);
}

/** The shop's figures do not speak for themselves. */
const needsWords = ({ state, record }: DayCloseShop) => state === "total" || state === "missing" || (state === "detail" && record.booking_id !== null);

/** A day of the past without its takings, on which Huerta was already there. */
function keys(shop: DayCloseShop, view: DayCloseView, today: string): { notOpened: boolean; totalHref: string | null } {
  const { record, state, partDay } = shop;
  if (view.openDay || record.first_record === null || view.day < record.first_record) return { notOpened: false, totalHref: null };
  const noTotal = state === "missing" || (state === "total" && record.revenue === null && !bookedLater(record));
  const typable = shop.typesTotals && ((record.sells_on === "scale" && noTotal) || partDay) && view.day >= addDays(today, -TOTAL_DAYS_BACK);
  return {
    notOpened: state === "missing" && !partDay,
    totalHref: typable ? `/pos/${shop.id}?cerrar=${view.day}&paso=ventas` : null,
  };
}

/**
 * The table, or null when there is nothing for it to say: with every shop on its till and only the
 * takings to show, "Por tienda" has it all. While the day runs there is none until a shop has closed.
 */
export function shopEvenings(view: DayCloseView, today: string, switchedOn: readonly FeatureKey[] = []): EveningTable | null {
  if (isQuietClosedDay(view)) return null;
  const columns = COLUMNS.filter((c): c is EveningColumn => c !== null && (c.feature === null || switchedOn.includes(c.feature)));
  const indexes = view.shops.map((_, i) => i);
  if (columns.every((c) => c === salesColumn) && !view.shops.some(needsWords)) return null;
  // A scale's total is the last thing typed before a shop is shut.
  if (view.openDay && !indexes.some((i) => view.shops[i].record.booking_id !== null || columns.some((c) => c.hasClosed?.(view, i)))) return null;

  const review = new Set(view.review.flatMap((r) => (r.kind === "no_detail" && r.shopIndex !== null ? [r.shopIndex] : [])));
  const rows = view.shops.map((shop, i): EveningRow => ({
    shopId: shop.id,
    name: shop.name,
    cells: columns.map((c) => c.cell(view, i)),
    line: shopDayLine(shop.record, shop.typesTotals, closedBecause(shop)),
    warn: review.has(i),
    ...keys(shop, view, today),
  }));
  const counted = indexes.filter((i) => view.summary.shops[i].moneyKnown);
  return {
    day: view.day,
    heads: columns.map((c) => c.head),
    rows,
    note: columns.includes(closedColumn) && !view.openDay && nobodyClosed(view) ? "Ese día no se cerró ninguna tienda desde la tablet." : null,
    total:
      rows.length < 2 || counted.length === 0
        ? null
        : {
            label: counted.length === rows.length ? "Total" : `Total ${totalOf(counted.map((i) => view.shops[i].name), rows.length)}`,
            cells: columns.map((c) => c.total?.(view, counted) ?? ""),
          },
  };
}
