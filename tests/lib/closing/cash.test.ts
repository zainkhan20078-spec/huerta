import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { beyondPoll, cashSum, commaGuess, countPieces, openingOf } from "@/lib/closing/cash";
import { CashResultSchema, ClosingInfoSchema } from "@/lib/closing/types";
import { addDays } from "@/lib/time";
import { CASH_CASES, type CashCase } from "../../fixtures/cash-cases";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, recordSale, setNow, setOpeningDays, setTills, submitEntry, value } from "../../sql/helpers";

const DAY = "2026-12-28";
const day = (n: number) => addDays(DAY, n);

describe("the pieces", () => {
  it("adds notes and coins in cents; nothing counted is null, one 0 is a count", () => {
    const pieces = { 5000: "2", 2000: "5", 1000: "4", 500: "3", 200: "9", 100: "9", 50: "9", 20: "14", 10: "11", 5: "6", 2: "5", 1: "5" };
    expect(countPieces(pieces)).toBe(29_085);
    expect(countPieces({})).toBeNull();
    expect(countPieces({ 5000: "" })).toBeNull();
    expect(countPieces({ 1: "0" })).toBe(0);
    expect(countPieces({ 100: "25+9" })).toBe(3_400);
  });

  it("asks about a figure without its comma, and only where it is more than the day took", () => {
    expect(commaGuess("31015", 59_240)).toBe(31_015);
    expect(commaGuess("310,15", 59_240)).toBeNull();
    expect(commaGuess("740", 59_240)).toBeNull();
    expect(commaGuess("1200", 200_000)).toBeNull();
  });

  it("opens with what was left and the cash taken after the count; not known is null", () => {
    expect(openingOf({ amount: 100, day: day(-1), after_cash: 5.2, counted_before: true })).toBe(105.2);
    expect(openingOf({ amount: null, day: day(-1), after_cash: 5.2, counted_before: true })).toBeNull();
  });
});

describe("what only this tablet knows", () => {
  const unsent = [{ at: 5, total: 3 }, { at: 15, total: 7 }];
  it("counts what the poll lacks once, and leaves out what came after the count", () => {
    // Polled at 20: two sales from before are still here, and 10 was charged since. Counted at 25.
    expect(beyondPoll({ counted: 25, polled: 20, sinceCount: 0, sincePoll: 10, unsent })).toEqual({ notInDay: 20, afterInDay: 0 });
    // Counted at 10, before the poll: the sale of 15 came after the count, and so did the 4 the poll already has.
    expect(beyondPoll({ counted: 10, polled: 20, sinceCount: 11, sincePoll: 0, unsent })).toEqual({ notInDay: 3, afterInDay: 4 });
  });
});

describe("the database and the tablet agree", () => {
  let db: PGlite;
  let apple: string;
  const at = (d: string, time: string) => madridInstant(db, d, time);

  beforeAll(async () => {
    db = await createTestDb({ clock: true });
    await db.exec("delete from public.calendar_events");
    await setNow(db, await at(day(-20), "08:00"));
    await setTills(db, [1]);
    for (const shop of [1, 3]) await setOpeningDays(db, shop, EVERY_DAY, day(-60));
    apple = await createProduct(db, { name: "Manzana" });
  });
  afterAll(() => db.close());
  beforeEach(() => db.exec("begin"));
  afterEach(() => db.exec("rollback"));

  async function both(c: CashCase) {
    const shop = c.till ? 1 : 3;
    const count = async (d: string, figures: object, unsent = 0) =>
      CashResultSchema.parse(
        (await submitEntry(db, "cash_count", shop, d, { float_left: 100, counted_at: await at(d, "21:40"), ...figures }, { unsent, actor: "owner" })).result,
      );
    const sell = async (eur: number) => recordSale(db, { shopId: shop, soldAt: await at(DAY, "18:00"), payment: "cash", items: [{ product_id: apple, grams_sold: 1000, price_per_kg: eur }] });
    const info = async () => ClosingInfoSchema.parse(await value(db, "public.closing_info($1::smallint, $2::date)", [shop, DAY]));

    await setNow(db, await at(DAY, "21:30"));
    if (c.before) await count(day(c.before === "yesterday" ? -1 : -2), { opening_float: 100, card_total: 0, bizum_total: 0, counted: 100 });
    for (const eur of c.till?.polled ?? []) await sell(eur);
    if (c.scale !== undefined) {
      const two = c.scale === "two_days";
      await submitEntry(db, "scale_sales", shop, DAY, { day_from: two ? day(-1) : DAY, scales: [{ scale_no: 1, printed_total: two ? 1204.8 : (c.scale as number), was_reset: true }], ...(c.till ? { answers: { mixed: "different_sales" } } : {}) }, { actor: "owner" });
    }
    const m = c.movements;
    if (m?.in) await submitEntry(db, "cash_movement", shop, DAY, { direction: "in", reason: "change_added", amount: m.in });
    if (m?.out) {
      const { event_id } = await submitEntry(db, "cash_movement", shop, DAY, { direction: "out", reason: "supplier", amount: m.out });
      if (m.back) await submitEntry(db, "cash_movement", shop, DAY, { cancels: event_id });
    }
    // The tablet's last poll: what comes after it, only the tablet knows.
    const received = (await info()).days[1];
    const after = c.till?.after ?? [];
    for (const eur of after) await sell(eur);
    await setNow(db, await at(DAY, "21:45"));
    const figures = { ...c.figures, ...(c.typed === undefined ? {} : { typed_takings: c.typed }) };
    const tablet = cashSum(figures, { day: received, notInDay: after.reduce((a, b) => a + b, 0), unsent: c.unsent });
    const server = await count(DAY, figures, c.unsent);
    return { tablet, server };
  }

  it("a till that was off for hours: the day says so, and neither gives a verdict", async () => {
    await setNow(db, await at(DAY, "11:00"));
    await recordSale(db, { shopId: 1, soldAt: await at(DAY, "11:00"), payment: "cash", items: [{ product_id: apple, grams_sold: 1000, price_per_kg: 200 }] });
    await setNow(db, await at(DAY, "13:00"));
    await db.query("insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_at, changed_by) values ('till', 1, true, false, now(), 'owner')");
    await setTills(db, [1], false);
    await setNow(db, await at(DAY, "21:00"));
    const day = ClosingInfoSchema.parse(await value(db, "public.closing_info(1::smallint, $1::date)", [DAY])).days[1];
    expect(day.part_day).toBe(true);
    const figures = { opening_float: 100, card_total: 0, bizum_total: 0, counted: 600 };
    expect(cashSum(figures, { day })).toMatchObject({ status: "unknown", missing: ["takings"], takings: null, difference: null });
    await setTills(db, [1]);
  });

  it.each(CASH_CASES)("$name", async (c) => {
    const { tablet, server } = await both(c);
    if (server.status === "none") throw new Error("no count");
    expect({ status: tablet.status, missing: tablet.missing, difference: tablet.difference }).toEqual(c.expect);
    expect(tablet).toEqual({
      status: server.status, missing: server.missing, previous_day: server.previous_day, opening_float: server.opening_float, takings: server.takings,
      takings_from: server.takings_from, card_total: server.card_total, bizum_total: server.bizum_total, cash_in: server.cash_in,
      cash_out: server.cash_out, expected: server.expected, counted: server.counted, difference: server.difference, without_bizum: server.without_bizum,
    });
  });
});
