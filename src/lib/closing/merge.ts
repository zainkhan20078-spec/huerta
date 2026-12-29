import type { Entry } from "@/lib/offline/outbox";
import { carefulDay, mergeCashCount, mergeCashMovement } from "./cash";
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

/** What the drawer of `day` rests on and the server's answer does not have yet, in whatever state: also what was refused or asked about. */
function moneyOnItsWay(own: readonly Entry[], { day, float }: ClosingDay): boolean {
  const from = float.day ?? day;
  return own.some(({ event }) => (event.kind === "cash_movement" || event.kind === "cash_count" || event.kind === "scale_sales") && event.day >= from && (event.kind === "scale_sales" ? event.payload.day_from : event.day) <= day);
}

/** The entry with the shop's time instead of the tablet's: TillClock.wrongBy(). */
function inShopTime(event: TillEvent, wrongBy: number): TillEvent {
  const right = (time: string) => new Date(Date.parse(time) + wrongBy).toISOString();
  const occurred_at = right(event.occurred_at);
  if (event.kind === "counts") {
    return { ...event, occurred_at, payload: { ...event.payload, items: event.payload.items.map((i) => ({ ...i, counted_at: right(i.counted_at) })) } };
  }
  if (event.kind === "cash_count") {
    const { counted_at, card_at, bizum_at, counting_from, others_at } = event.payload;
    const times = Object.fromEntries(Object.entries({ card_at, bizum_at, counting_from, others_at }).flatMap(([name, at]) => (at === undefined ? [] : [[name, right(at)]])));
    return { ...event, occurred_at, payload: { ...event.payload, ...times, counted_at: right(counted_at) } };
  }
  return { ...event, occurred_at };
}

/** `connected`: false = the server's answer may be an old one, and the drawer then has no "Faltan" and no "Sobran". */
export function mergedDay(info: ClosingInfo, day: string, own: readonly Entry[], wrongBy = 0, connected = true): ClosingDay {
  const merged = ownDay(info, day, own, wrongBy);
  const sure = moneyOnItsWay(own.filter((e) => !hasIt(info, e)), merged) ? carefulDay(merged, "unsent_entries") : merged;
  return connected ? sure : carefulDay(sure, "no_connection");
}

/** The server's answer has it already, or has the later one that took its place: the tablet only has not forgotten it yet. */
function hasIt(info: ClosingInfo, { id, state, event }: Entry): boolean {
  const later = (at: string | undefined) => state === "delivered" && at !== undefined && Date.parse(at) >= Date.parse(event.occurred_at);
  return info.days.some((d) => {
    if (event.kind === "cash_movement") return d.movements.some((m) => m.id === id);
    if (event.kind !== "cash_count") return event.kind === "scale_sales" && d.booking !== null && (d.booking.id === id || (event.day === d.booking.day_to && later(d.booking.made_at)));
    return d.day === event.day && d.cash.status !== "none" && (d.cash.count_id === id || later(d.cash.made_at) || (state === "delivered" && Date.parse(d.cash.counted_at) > Date.parse(event.payload.counted_at)));
  });
}

function ownDay(info: ClosingInfo, day: string, own: readonly Entry[], wrongBy: number): ClosingDay {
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
