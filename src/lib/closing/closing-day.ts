import { addDays, formatLongDayEs, madridParts, madridToday } from "@/lib/time";
import { sumEur } from "@/lib/money";
import type { TillEvent } from "./events";
import type { CashMovement, ClosingDay, ClosingInfo } from "./types";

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

type Moved = Pick<CashMovement, "id" | "direction" | "amount" | "cancels"> & { day: string };

/** Put in, or below zero taken out, on the days between the two, without what was taken back. */
function movedBetween(moves: readonly Moved[], after: string, before: string): number {
  const back = new Set(moves.map((m) => m.cancels));
  return sumEur(moves.filter((m) => m.day > after && m.day < before && m.cancels === null && !back.has(m.id)).map((m) => (m.direction === "in" ? m.amount : -m.amount)));
}

/** What was left, and what was moved since on days off (private.opening_float). Less than nothing cannot be: not known. */
function floatFrom(left: number | null, moved: number): Pick<ClosingDay["float"], "amount" | "moved"> {
  if (left === null) return { amount: null, moved: null };
  const amount = sumEur([left, moved]);
  return { amount: amount < 0 ? null : amount, moved };
}

/** The float of a day the server has not made yet, from the last day the drawer was counted or the shop opened. */
function nextFloat(info: Pick<ClosingInfo, "days">, day: string): ClosingDay["float"] {
  const earlier = info.days.filter((d) => d.day < day);
  const from = earlier.filter((d) => d.cash.status !== "none" || d.state !== "closed").at(-1) ?? earlier.at(-1);
  if (from === undefined) return { amount: null, day: null, after_cash: null, moved: null, counted_before: false };
  const moves = earlier.flatMap((d) => d.movements.map((m) => ({ ...m, day: d.day })));
  const left = from.cash.status === "none" ? null : from.cash.float_left;
  return {
    ...floatFrom(left, movedBetween(moves, from.day, day)),
    day: from.day,
    // Cash taken after that count is not known here.
    after_cash: null,
    counted_before: from.cash.status !== "none" || from.float.counted_before,
  };
}

/**
 * The float of `day` with what this tablet has not sent yet: the count of an earlier evening, and money moved since
 * on days off. `own`: saved entries, oldest first.
 */
export function withOwnFloat(info: ClosingInfo, known: ClosingDay, own: readonly TillEvent[]): ClosingDay {
  const { float, day } = known;
  const seen = new Set(info.days.flatMap((d) => d.movements.map((m) => m.id)));
  const counts = new Set(info.days.flatMap((d) => (d.cash.status === "none" ? [] : [d.cash.count_id])));
  const count = own
    .flatMap((e) => (e.kind === "cash_count" && e.day < day && (float.day === null || e.day >= float.day) && !counts.has(e.event_id) ? [e] : []))
    .sort((a, b) => a.day.localeCompare(b.day))
    .at(-1);
  const moves: Moved[] = info.days.flatMap((d) => d.movements.map((m) => ({ ...m, day: d.day })));
  let added = false;
  for (const e of own) {
    if (e.kind !== "cash_movement" || e.day >= day || seen.has(e.event_id)) continue;
    const { payload } = e;
    if ("cancels" in payload) {
      const old = moves.find((m) => m.id === payload.cancels);
      if (old) moves.push({ ...old, id: e.event_id, cancels: old.id });
    } else moves.push({ id: e.event_id, day: e.day, direction: payload.direction, amount: payload.amount, cancels: null });
    added = true;
  }
  if (count === undefined && !added) return known;

  const from = count?.day ?? float.day;
  if (from === null) return known;
  const mine = movedBetween(moves.filter((m) => !seen.has(m.id)), from, day);
  // What the server has moved already stays, unless the count is of a later day than its own.
  const theirs = from === float.day ? (float.moved ?? movedBetween(moves.filter((m) => seen.has(m.id)), from, day)) : movedBetween(moves.filter((m) => seen.has(m.id)), from, day);
  const left = count ? count.payload.float_left : float.amount === null ? null : sumEur([float.amount, -(float.moved ?? 0)]);
  return {
    ...known,
    float: { ...floatFrom(left, sumEur([theirs, mine])), day: from, after_cash: count ? null : float.after_cash, counted_before: float.counted_before || count !== undefined },
  };
}

/** A day of which the server has said nothing yet: a tablet that has had no network since the evening before. */
export function emptyDay(info: Pick<ClosingInfo, "count_candidates" | "days">, day: string): ClosingDay {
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
    float: nextFloat(info, day),
    movements: [],
    tickets: { count: 0, total: 0, bizum: 0 },
  };
}

/** `day` as the server last had it. */
export function dayIn(info: ClosingInfo, day: string): ClosingDay {
  return info.days.find((d) => d.day === day) ?? emptyDay(info, day);
}
