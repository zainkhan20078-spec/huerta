import type { Entry } from "@/lib/offline/outbox";
import { mergeCashCount, mergeCashMovement } from "./cash";
import { closingDayAt, dayIn, withOwnFloat } from "./closing-day";
import { mergeCounts } from "./count-draft";
import type { TillEvent, TillEventKind } from "./events";
import { mergeScaleSales } from "./scale-sales";
import type { ClosingDay, ClosingInfo } from "./types";
import { wasteOfDay } from "./waste";

/**
 * The evening as it is on this tablet: what the server last said, and what the server does not have yet. One
 * function per kind, in its owner's file; each may meet an entry the server's day has already, and then changes
 * nothing. Pure and client-safe.
 */

type Merge = (day: ClosingDay, event: TillEvent, info: ClosingInfo) => ClosingDay;

const MERGE: Record<Exclude<TillEventKind, "waste" | "prices_set">, Merge> = {
  counts: mergeCounts,
  scale_sales: mergeScaleSales,
  cash_movement: mergeCashMovement,
  cash_count: mergeCashCount,
  day_finish: mergeFinish,
};

/** As private.apply_day_finish: the latest hour of that evening stands, and a later day never moves it. */
function mergeFinish(day: ClosingDay, { occurred_at }: TillEvent): ClosingDay {
  const later = day.finished_at === null || (Date.parse(occurred_at) > Date.parse(day.finished_at) && closingDayAt(new Date(occurred_at)) <= day.day);
  return later ? { ...day, finished_at: occurred_at } : day;
}

/** On its way, or there already. What was asked about or refused is not saved: it is no part of the day. */
export const isSaved = ({ state }: Pick<Entry, "state">): boolean => state === "held" || state === "pending" || state === "delivered";

/** A total typed on Monday may be Saturday's too. */
export function concerns({ event }: Pick<Entry, "event">, day: string): boolean {
  return event.kind === "scale_sales" ? event.payload.day_from <= day && day <= event.day : event.day === day;
}

/** The entry with the shop's time instead of the tablet's: TillClock.wrongBy(). */
function inShopTime(event: TillEvent, wrongBy: number): TillEvent {
  const right = (time: string) => new Date(Date.parse(time) + wrongBy).toISOString();
  const occurred_at = right(event.occurred_at);
  if (event.kind === "counts") {
    return { ...event, occurred_at, payload: { ...event.payload, items: event.payload.items.map((i) => ({ ...i, counted_at: right(i.counted_at) })) } };
  }
  if (event.kind === "cash_count") return { ...event, occurred_at, payload: { ...event.payload, counted_at: right(event.payload.counted_at) } };
  return { ...event, occurred_at };
}

export function mergedDay(info: ClosingInfo, day: string, own: readonly Entry[], wrongBy = 0): ClosingDay {
  const saved = own.filter(isSaved).sort((a, b) => a.seq - b.seq);
  const known = withOwnFloat(info, dayIn(info, day), saved.map((e) => e.event));
  const entries = saved
    .filter((e) => concerns(e, day))
    .map((e) => ({ event: inShopTime(e.event, wrongBy) }));
  if (entries.length === 0) return known;

  const here = new Set(known.waste.map((w) => w.event_id));
  const added = wasteOfDay(info, entries, day).notes.filter((n) => !here.has(n.event_id)).map((n) => ({ ...n, voided_at: null }));
  const start: ClosingDay = added.length === 0 ? known : { ...known, waste: [...known.waste, ...added].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) };
  return entries.reduce((d, { event }) => (event.kind === "waste" || event.kind === "prices_set" ? d : MERGE[event.kind](d, event, info)), start);
}
