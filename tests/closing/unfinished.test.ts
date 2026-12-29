import { describe, expect, it } from "vitest";
import { unfinishedSteps } from "@/lib/closing/unfinished";
import { eveningOf } from "@/lib/closing/status";
import { mergedDay } from "@/lib/closing/merge";
import { CLOSING_STEPS, type ClosingInfo } from "@/lib/closing/types";
import { counts, DAY, drawer, finish, info, LIST, SATURDAY, total } from "./world";
import type { Entry } from "@/lib/offline/outbox";

/** Saturday 26, seen on Monday 28 at 08:00. The drawer and the scale's total were done in this shop before. */
const known: Partial<ClosingInfo> = { scale_totals: [{ day: "2026-12-23", day_from: "2026-12-23", scale_no: 1, unused: false, printed_total: 500, was_reset: true, takings: 500 }] };
const before = (more: Partial<ClosingInfo> = {}, saturday: object = {}): ClosingInfo => {
  const i = info({ ...known, ...more });
  return { ...i, days: [{ ...i.days[0], state: "missing", float: { amount: 100, day: "2026-12-24", after_cash: 0, counted_before: true }, ...saturday }, i.days[1]] };
};
const left = (i: ClosingInfo, own: Entry[] = [], today = DAY, charged = 0) => {
  const day = mergedDay(i, SATURDAY, own);
  return unfinishedSteps(i, day, eveningOf(day, { steps: CLOSING_STEPS, actor: "staff", current: false, tillOn: false, entries: own }), today, { day: mergedDay(i, DAY, own), charged });
};
const on = { day: SATURDAY };

describe("an evening nobody finished", () => {
  it("is offered for its money, and only for that", () => {
    expect(left(before())).toEqual(["scale_sales", "cash_count"]);
    expect(left(before(), [total(1, 592.4, on)])).toEqual(["cash_count"]);
    expect(left(before(), [counts(1, LIST, on)])).toEqual(["scale_sales", "cash_count"]);
    expect(left(before(), [total(1, 592.4, on), drawer(2, 290, on)])).toEqual([]);
  });

  it("is not offered after «Terminar así», which was an answer", () => {
    expect(left(before(), [finish(1, "2026-12-26T21:10:00+01:00", on)])).toEqual([]);
  });

  it("is not offered for a day the shop was shut, nor while its own closing still runs", () => {
    expect(left(before({}, { state: "closed" }))).toEqual([]);
    expect(left(before(), [], SATURDAY)).toEqual([]);
    // Old data: what the server said yesterday about the day before is not news today.
    expect(left(before(), [], "2026-12-29")).toEqual([]);
  });

  it("with opening days not set, only if something was recorded that day", () => {
    expect(left(before({ opening_days_set: false }))).toEqual([]);
    expect(left(before({ opening_days_set: false }, { tickets: { count: 0, total: 0, bizum: 0 }, movements: [{ id: LIST[0], direction: "out", reason: "supplier", amount: 5, occurred_at: "2026-12-26T12:00:00Z", cancels: null }] }))).toEqual(["scale_sales", "cash_count"]);
  });

  it("reminds only of what can still be done: yesterday's money cannot be counted once today's has moved", () => {
    const monday = (more: object) => ({ ...before(), days: [before().days[0], { ...before().days[1], ...more }] }) as ClosingInfo;
    expect(left(before(), [], DAY, 1)).toEqual(["scale_sales"]);
    expect(left(monday({ tickets: { count: 2, total: 9, bizum: 0 } }))).toEqual(["scale_sales"]);
    expect(left(monday({ movements: [{ id: LIST[0], direction: "out", reason: "supplier", amount: 5, occurred_at: "2026-12-28T09:00:00Z", cancels: null }] }))).toEqual(["scale_sales"]);
    // Counted this morning, on the tablet and not yet sent.
    expect(left(before(), [drawer(9, 200)])).toEqual(["scale_sales"]);
    // A total already typed today: what Saturday's paper said is in it.
    expect(left(before(), [total(9, 100)])).toEqual(["cash_count"]);
  });

  it("names no step the shop had never done: the switch may be a day old", () => {
    expect(left(before({ scale_totals: [] }))).toEqual(["cash_count"]);
    expect(left(before({}, { float: { amount: null, day: null, after_cash: null, counted_before: false } }))).toEqual(["scale_sales"]);
  });
});
