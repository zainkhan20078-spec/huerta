import { REPORT_TIME } from "./day-close/types";
import { SCALE_SELLS_FROM_HOUR } from "./stock-currency";
import { formatTimeMadrid, madridToday } from "./time";

/**
 * Days on which a shop's till was switched on or off while the shop was selling. They have
 * tickets and look complete, but its scale sold the rest of the day without a record: they are no
 * day to average, and the stock is not known after them (rule R2, src/lib/stock-currency.ts).
 */

/** A real change of a shop's till: it was the opposite until then (loadTillChanges). */
export interface TillChange {
  shop_id: number;
  /** ISO time. */
  at: string;
  on: boolean;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const OPENS = SCALE_SELLS_FROM_HOUR * 60;
const CLOSES = minutesOf(REPORT_TIME);
/** An hour without the till leaves the day as good as complete: a switch that was tried, or moved once the door was shut. */
const TOLERATED_MINUTES = 60;

export function tillPartDays(changes: readonly TillChange[], shopId: number): Set<string> {
  const days = new Map<string, TillChange[]>();
  for (const change of changes.filter((c) => c.shop_id === shopId).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const day = madridToday(new Date(change.at));
    days.set(day, [...(days.get(day) ?? []), change]);
  }
  const part = new Set<string>();
  for (const [day, switched] of days) {
    let since = OPENS;
    let off = 0;
    for (const change of switched) {
      const at = Math.min(CLOSES, Math.max(OPENS, minutesOf(formatTimeMadrid(change.at))));
      if (change.on) off += at - since;
      since = at;
    }
    if (!switched[switched.length - 1].on) off += CLOSES - since;
    if (off > TOLERATED_MINUTES) part.add(day);
  }
  return part;
}
