import { REPORT_TIME } from "@/lib/day-close/types";
import { addDays, formatTimeMadrid, madridToday } from "@/lib/time";

/** Before the closing report goes out, today's sales are still coming in. */
export function stillSelling(now: Date): boolean {
  return formatTimeMadrid(now) < REPORT_TIME;
}

/** The days averaged for an order: as many as a week has, so that every weekday counts once. */
export const AVERAGED_DAYS = 7;

/**
 * The last day before `day` whose sales are all in. Today is one only once the shops are closed:
 * half a day is neither a day of sales nor nothing, so until then the same weekday of last week
 * stands in its place, and the average does not move while the shops sell.
 */
export function lastWholeDay(day: string, now: Date): string {
  const today = madridToday(now);
  const last = stillSelling(now) ? addDays(today, -1) : today;
  const before = addDays(day, -1);
  return before < last ? before : last;
}

/** `count` days up to `last`, in order. */
export function daysUpTo(last: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(last, i - count + 1));
}
