import { describe, expect, it } from "vitest";
import { countQuestion, productsProblem, restOf, scaleQuestion, takingsOf, wasteQuestion } from "@/lib/closing/questions";
import type { ClosingDay, ClosingInfo, ScaleTotal } from "@/lib/closing/types";
import type { StockRow } from "@/lib/stock";
import { addDays } from "@/lib/time";
import { CASE_SIZE, COUNT_CASES, SCALE_CASES, WASTE_CASES, type ScaleCase, type StockCase } from "../../fixtures/question-cases";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const TODAY = "2026-12-28";

const rowOf = (c: StockCase): StockRow => ({
  shop_id: 3,
  product_id: PRODUCT,
  remaining_grams: c.record,
  remaining_crates: c.record / CASE_SIZE,
  ...(c.basis === "current" ? {} : { basis: c.basis }),
});

const emptyDay = (day: string): ClosingDay => ({
  day, state: "missing", finished_at: null, count_list: null, to_count: 0, counted: [], waste: [], booking: null,
  float: { amount: null, day: null, after_cash: null, moved: null, counted_before: false },
  cash: { status: "none", cash_in: 0, cash_out: 0 }, movements: [], tickets: { count: 0, total: 0, bizum: 0 },
});

function infoOf(c: Pick<ScaleCase, "history">): ClosingInfo {
  const nights = new Map<number, ScaleTotal[]>();
  const totals = [...c.history].sort((a, b) => b.before - a.before).map((h): ScaleTotal => {
    // What the server derives: the printed total less an uncleared night before it.
    const row = { day: addDays(TODAY, -h.before), day_from: addDays(TODAY, -h.before), scale_no: h.scale, unused: h.total === null, printed_total: h.total, was_reset: h.total === null ? null : (h.reset ?? true), takings: h.total };
    nights.set(h.before, [...(nights.get(h.before) ?? []), row]);
    return row;
  });
  // The shop opens every day.
  const last = Math.min(...c.history.map((h) => h.before));
  const without = Number.isFinite(last) ? Array.from({ length: Math.min(last, 7) - 1 }, (_, i) => addDays(TODAY, i + 1 - Math.min(last, 7))) : [];
  return {
    today: TODAY, previous_day: addDays(TODAY, -1), opening_days_set: true, days: [emptyDay(addDays(TODAY, -1)), emptyDay(TODAY)],
    count_candidates: [], counted_before: [], waiting: [], crate_grams: [], days_without_total: without, scale_totals: totals.reverse(),
  };
}

const payloadOf = (c: ScaleCase) => ({ day_from: addDays(TODAY, -(c.from ?? 0)), scales: [...c.scales], answers: c.answers });

describe("¿Seguro?", () => {
  it.each(WASTE_CASES)("waste: $name", (c) => {
    expect(wasteQuestion(c.amount, { row: rowOf(c), caseSize: CASE_SIZE })?.question ?? null).toBe(c.asks ? "over_stock" : null);
  });

  it.each(COUNT_CASES)("count: $name", (c) => {
    expect(countQuestion(c.amount, { ...c, row: rowOf(c), caseSize: CASE_SIZE })?.question ?? null).toBe(c.asks ? "far_off" : null);
  });

  it("never tells what the record holds, and asks nothing about a product the poll does not know", () => {
    for (const c of COUNT_CASES.filter((x) => x.asks)) expect(countQuestion(c.amount, { ...c, row: rowOf(c), caseSize: CASE_SIZE })?.data).toEqual({ nothing: c.amount === 0 });
    // The row holds this evening's first answer: it says nothing about the second, and the server judges that.
    for (const tillOn of [true, false]) expect(countQuestion(60_000, { row: rowOf(COUNT_CASES[3]), caseSize: CASE_SIZE, countedBefore: true, tillOn, countedTonight: true })).toBeNull();
    for (const tillOn of [true, false]) expect(countQuestion(45_000, { row: undefined, caseSize: CASE_SIZE, countedBefore: false, tillOn })).toBeNull();
  });
});

describe("a scale total", () => {
  it.each(SCALE_CASES)("$name", (c) => {
    expect(scaleQuestion(payloadOf(c), TODAY, infoOf(c))?.question ?? null).toBe(c.asks);
  });

  it("says the sum of a night that was not cleared, and books it once", () => {
    const history = [{ before: 1, scale: 1, total: 612.4, reset: false }];
    const asked = scaleQuestion({ day_from: TODAY, scales: [{ scale_no: 1, printed_total: 1204.8, was_reset: true }] }, TODAY, infoOf({ history }));
    expect(asked).toEqual({ question: "not_reset", data: { scale_no: 1, day: "2026-12-27", previous_total: 612.4, printed_total: 1204.8, today: 592.4 } });
    expect(takingsOf({ day_from: TODAY, scales: [{ scale_no: 1, printed_total: 1204.8, was_reset: true, deducts: true }] }, infoOf({ history }))).toBe(592.4);
    // The paper says less than what it should still hold: there is nothing to take off.
    expect(scaleQuestion({ day_from: TODAY, scales: [{ scale_no: 1, printed_total: 592.4, was_reset: true }] }, TODAY, infoOf({ history }))?.data.today).toBeNull();
  });

  it("asks before replacing tonight's booking, and before adding to a day the tablet sold", () => {
    const info = infoOf({ history: [] });
    const payload = { day_from: TODAY, scales: [{ scale_no: 1, printed_total: 100, was_reset: true }] };
    const id = "22222222-2222-4222-8222-222222222222";
    info.days[1] = { ...info.days[1], booking: { id, day_from: TODAY, day_to: TODAY, has_products: false, made_at: "2026-12-28T20:12:00Z", takings: 90, earlier: [], scales: [] } };
    expect(scaleQuestion(payload, TODAY, info)).toEqual({ question: "replace", data: { booking_id: id, takings: 90 } });
    expect(scaleQuestion({ ...payload, replaces: id }, TODAY, info)).toBeNull();
    info.days[1] = { ...info.days[1], booking: null, tickets: { count: 3, total: 12, bizum: 0 } };
    expect(scaleQuestion(payload, TODAY, info)?.question).toBe("mixed");
    expect(scaleQuestion({ ...payload, answers: { mixed: "different_sales" } }, TODAY, info)).toBeNull();
  });
});

describe("the products of a scale", () => {
  const paper = { articles: 2, grams: 14_000, amount: 32, rows: [{ product_id: PRODUCT, grams: 10_000, amount: 20 }, { product_id: PRODUCT, grams: 4_000, amount: 12 }] };

  it("fit the paper: every article, and at most 1 % of the amount or the weight missing", () => {
    expect(productsProblem(paper, 32)).toBeNull();
    expect(productsProblem({ ...paper, articles: 3 }, 32)).toBe("articles");
    expect(productsProblem({ ...paper, amount: 32.65 }, 32)).toBe("amount");
    expect(productsProblem({ ...paper, grams: 14_300 }, 32)).toBe("weight");
    expect(productsProblem({ ...paper, amount: 32.16 }, 32)).toBeNull();
    expect(restOf({ ...paper, articles: 5, grams: 15_240, amount: 36.35 }, 32)).toEqual({ articles: 3, amount: 4.35, grams: 1240, takings: 0 });
  });

  it("are the takings: what is sold without a product is added, what the scale took off the ticket is taken off", () => {
    // 617.30 of rows, 24.90 of discounts, 592.40 taken.
    const day = { articles: 1, amount: 617.3, rows: [{ product_id: PRODUCT, grams: 160_000, amount: 617.3 }] };
    expect([productsProblem(day, 592.4), productsProblem({ ...day, discounts: 24.9 }, 592.4), restOf(day, 592.4).takings]).toEqual(["amount", null, -24.9]);
    expect(productsProblem({ ...paper, no_product: 3, returns: 1 }, 34)).toBeNull();
    // 20 EUR of rows under a total of 592 EUR.
    expect(productsProblem({ articles: 1, amount: 20, rows: [{ product_id: PRODUCT, grams: 1000, amount: 20 }] }, 592.4)).toBe("amount");
  });

  it("are asked about when something small is missing", () => {
    const scales = [{ scale_no: 1, printed_total: 30, was_reset: true, products: { ...paper, amount: 32.16, discounts: 2 } }];
    expect(scaleQuestion({ day_from: TODAY, scales }, TODAY, infoOf({ history: [] }))).toEqual({ question: "unexplained", data: { scale_no: 1, amount: 0.16, grams: 0, takings: 0 } });
    expect(scaleQuestion({ day_from: TODAY, scales, answers: { unexplained: "accept" } }, TODAY, infoOf({ history: [] }))).toBeNull();
  });
});
