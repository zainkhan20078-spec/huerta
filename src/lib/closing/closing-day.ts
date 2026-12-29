import { addDays, formatLongDayEs, madridParts, madridToday } from "@/lib/time";
import type { ClosingDay, ClosingInfo } from "./types";

/** Which evening is being closed. Client-safe, pure. */

/** An evening lasts until 06:00 of the next morning: who closes at 00:40 closes yesterday. */
const EVENING_ENDS_AT = 6;

/** The day a shop closes at `now` (private.business_day). */
export function closingDayAt(now: Date): string {
  const today = madridToday(now);
  return madridParts(now).hour < EVENING_ENDS_AT ? addDays(today, -1) : today;
}

/** "sábado 26" */
export const shortDay = (day: string): string => formatLongDayEs(day).split(" de ")[0];

/** A day of which the server has said nothing yet: a tablet that has had no network since the evening before. */
export function emptyDay(info: Pick<ClosingInfo, "count_candidates" | "days">, day: string): ClosingDay {
  const before = info.days.filter((d) => d.day < day).at(-1);
  const last = before?.cash.status === "none" ? undefined : before?.cash;
  return {
    day,
    state: "not_yet",
    finished_at: null,
    count_list: null,
    to_count: info.count_candidates.length,
    counted: [],
    waste: [],
    booking: null,
    cash: { status: "none", cash_in: 0, cash_out: 0 },
    // What was left the evening before, if that evening is known; cash taken after it is not.
    float: { amount: last?.float_left ?? null, day: before?.day ?? null, after_cash: null, counted_before: last !== undefined || before?.float.counted_before === true },
    movements: [],
    tickets: { count: 0, total: 0, bizum: 0 },
  };
}

/** `day` as the server last had it. */
export function dayIn(info: ClosingInfo, day: string): ClosingDay {
  return info.days.find((d) => d.day === day) ?? emptyDay(info, day);
}
