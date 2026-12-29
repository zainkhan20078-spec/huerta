import { AFTER_LAST_SALE, type Evening } from "./status";
import type { ClosingDay, ClosingInfo, ClosingStepId } from "./types";

function somethingRecorded(day: ClosingDay): boolean {
  return day.tickets.count + day.waste.length + day.counted.length + day.movements.length > 0 || day.booking !== null || day.cash.status !== "none";
}

/** The shop had done this step before that day. If not, its switch may be younger than the day. */
function doneBefore(id: ClosingStepId, info: ClosingInfo, day: ClosingDay): boolean {
  return id === "cash_count" ? day.float.counted_before : info.scale_totals.some((t) => t.day < day.day);
}

/**
 * What of its money the last opening day still lacks, on a till that opens the next morning; empty = say nothing.
 * `day` and `evening`: that day as the tablet has it. `today`: the day that would be closed now.
 * "Terminar así" was an answer, and yesterday's shelf cannot be counted any more.
 */
export function unfinishedSteps(info: ClosingInfo, day: ClosingDay, evening: Evening, today: string): ClosingStepId[] {
  if (info.today !== today || day.day !== info.previous_day || evening.finishedAt !== null || day.state === "closed") return [];
  if (!info.opening_days_set && !somethingRecorded(day)) return [];
  return evening.missing.filter((id) => AFTER_LAST_SALE.includes(id) && doneBefore(id, info, day));
}
