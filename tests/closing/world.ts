import type { TillEventKind, TillEventPayload } from "@/lib/closing/events";
import { emptyDay } from "@/lib/closing/closing-day";
import type { ClosingDay, ClosingInfo } from "@/lib/closing/types";
import type { Entry } from "@/lib/offline/outbox";
import { uuid } from "../support/till-world";

/** One evening of one shop, Monday 28 December 2026, as the tablet holds it. */

export const DAY = "2026-12-28";
export const SATURDAY = "2026-12-26";
export const at = (time: string, day = DAY) => `${day}T${time}:00.000+01:00`;
export const LIST = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => uuid(100 + n));

export function info(more: Partial<ClosingInfo> = {}): ClosingInfo {
  const base: ClosingInfo = {
    today: DAY,
    previous_day: SATURDAY,
    opening_days_set: true,
    days: [] as unknown as ClosingInfo["days"],
    count_candidates: LIST,
    counted_before: [],
    waiting: [],
    crate_grams: [],
    days_without_total: [],
    scale_totals: [],
  };
  return { ...base, days: [emptyDay(base, SATURDAY), emptyDay(base, DAY)], ...more };
}

export const withDay = (day: Partial<ClosingDay>, more: Partial<ClosingInfo> = {}): ClosingInfo => {
  const i = info(more);
  return { ...i, days: [i.days[0], { ...i.days[1], ...day }] };
};

export function entry<K extends TillEventKind>(n: number, kind: K, payload: TillEventPayload<K>, more: Partial<Entry> & { at?: string; day?: string } = {}): Entry {
  const { at: when = at("21:00"), day = DAY, ...rest } = more;
  return {
    id: uuid(n), seq: n, state: "pending", attempts: 0, label: { title: kind, detail: String(n) },
    event: { event_id: uuid(n), shop_id: 3, day, occurred_at: when, kind, payload } as Entry["event"],
    ...rest,
  };
}

export const waste = (n: number, more: Parameters<typeof entry>[3] = {}, grams = 3000) => entry(n, "waste", { product_id: LIST[0], grams, entry: "typed" }, more);
export const counts = (n: number, products: readonly string[], more: Parameters<typeof entry>[3] = {}, grams = 9000) =>
  entry(n, "counts", { context: "closing", list: LIST, items: products.map((product_id, i) => ({ id: uuid(n * 1000 + i), product_id, counted_at: more.at ?? at("20:47"), grams, quarters: 2 })) }, { at: at("20:47"), ...more });
export const total = (n: number, printed_total: number, more: Parameters<typeof entry>[3] & { from?: string } = {}) => {
  const { from = more.day ?? DAY, ...rest } = more;
  return entry(n, "scale_sales", { day_from: from, scales: [{ scale_no: 1, printed_total, was_reset: true }] }, rest);
};
export const drawer = (n: number, counted: number, more: Parameters<typeof entry>[3] & { bizum?: number | null } = {}) => {
  const { bizum = 24, ...rest } = more;
  return entry(n, "cash_count", { opening_float: 100, card_total: 310.15, bizum_total: bizum, float_left: 100, counted, counted_at: more.at ?? at("21:08") }, { at: at("21:08"), ...rest });
};
export const finish = (n: number, when = at("21:12"), more: Partial<Entry> & { day?: string } = {}) => entry(n, "day_finish", {}, { at: when, ...more });
