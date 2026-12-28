import { MINUS } from "@/lib/admin/figures";
import { eventParts } from "@/lib/calendar-names";
import { dayOfWeekFactorPercent } from "@/lib/forecast/advisor";
import { weekdayOf } from "@/lib/time";
import type { CountedDay } from "./types";

/** The days whose fiestas count for an order, and in what: "fruta +30 %", "uvas ×3,5". Pure. */

export interface StripEvent {
  event_date: string;
  event_name: string;
  shops_closed: boolean;
  demand_multiplier: number;
  affected_categories: readonly string[];
  affected_product_ids: readonly string[];
}

const factor = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const list = new Intl.ListFormat("es-ES", { type: "conjunction" });

/** 1.3 -> "+30 %", 0.85 -> "−15 %", 3.5 -> "×3,5": from twice as much on, how many times. */
export function percentChange(multiplier: number): string {
  if (multiplier >= 2) return `×${factor.format(multiplier)}`;
  const percent = Math.round((multiplier - 1) * 100);
  return `${percent < 0 ? MINUS : "+"}${Math.abs(percent)}\u00a0%`;
}

/** What it is about in front: nothing when it is everything. */
function effectOf(event: StripEvent): string {
  const change = percentChange(event.demand_multiplier);
  const { detail } = eventParts(event.event_name);
  if (detail !== null) return `${detail} ${change}`;
  if (event.affected_categories.length > 0) return `${list.format(event.affected_categories.map((c) => c.toLocaleLowerCase("es")))} ${change}`;
  return event.affected_product_ids.length > 0 ? `algún producto ${change}` : change;
}

/** `bought`: the order is for this day. Of the others, only the fiestas count for it. */
export function countedDay(date: string, calendar: readonly StripEvent[], closedShops: string[], bought = false): CountedDay {
  const events = calendar.filter((e) => e.event_date === date);
  const closure = events.find((e) => e.shops_closed);
  if (closure) return { date, closed: closure.event_name, events: [], weekdayEffect: null, closedShops: [] };
  const byName = new Map<string, string[]>();
  for (const event of events) {
    const { event: name } = eventParts(event.event_name);
    byName.set(name, [...(byName.get(name) ?? []), ...(event.demand_multiplier === 1 ? [] : [effectOf(event)])]);
  }
  const weekday = dayOfWeekFactorPercent(weekdayOf(date));
  return {
    date,
    closed: null,
    events: [...byName].map(([name, effects]) => ({ name, effects })),
    // On a later fiesta its own effect is what matters; the day bought for multiplies by both.
    weekdayEffect: weekday === 100 || (byName.size > 0 && !bought) ? null : percentChange(weekday / 100),
    closedShops,
  };
}
