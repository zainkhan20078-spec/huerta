import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CashDaysSchema, CashResultSchema, ClosingInfoSchema, type CashResult } from "@/lib/closing/types";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, recordSale, refusal, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/** Migration 20261230400000: counting the drawer. Shop 1 sells at the till, Shop 3 on its scale. Monday 28 December. */
const DAY = "2026-12-28";
const day = (n: number) => addDays(DAY, n);
let db: PGlite;
let apple: string;
const at = (d: string, time: string) => madridInstant(db, d, time);
const clock = async (time: string, d = DAY) => setNow(db, await at(d, time));

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await setNow(db, await at(day(-20), "08:00"));
  await setTills(db, [1, 2]);
  for (const shop of [1, 3]) await setOpeningDays(db, shop, EVERY_DAY, day(-60));
  apple = await createProduct(db, { name: "Manzana" });
});
afterAll(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

/** A drawer as somebody counts it now. A figure of null is "No lo sé". */
const count = async (shop: number, figures: object, o: { day?: string; counted?: string; unsent?: number; actor?: "owner"; at?: string; device?: string } = {}) =>
  CashResultSchema.parse(
    (await submitEntry(db, "cash_count", shop, o.day ?? DAY, { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted_at: o.counted ?? new Date(await value<string>(db, "now()::text")).toISOString(), ...figures }, o)).result,
  );
const move = (shop: number, payload: object) => submitEntry(db, "cash_movement", shop, DAY, payload);
const sell = async (shop: number, eur: number, time: string, o: { payment?: string; id?: string; day?: string; device?: string } = {}) =>
  recordSale(db, { shopId: shop, deviceId: o.device, soldAt: await at(o.day ?? DAY, time), payment: o.payment ?? "cash", items: [{ product_id: apple, grams_sold: 1000, price_per_kg: eur }] });
const result = async (shop: number, d = DAY) => CashResultSchema.parse(await value(db, "private.cash_result($1::smallint, $2::date)", [shop, d]));
const verdict = (r: CashResult) => (r.status === "none" ? null : [r.status, r.missing, r.expected, r.difference]);

describe("the sum", () => {
  it("float + takings − card − Bizum − paid out, and what is missing or over", async () => {
    await clock("21:20");
    await submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 592.4, was_reset: true }] });
    await move(3, { direction: "out", reason: "supplier", amount: 60 });
    await clock("21:38");
    const r = await count(3, { card_total: 310.15, bizum_total: 24, counted: 290.85 });
    expect(verdict(r)).toEqual(["short", [], 298.25, -7.4]);
    expect(r).toMatchObject({ takings: 592.4, takings_from: "scale", cash_out: 60, after_count: null, without_bizum: null, versions: 1 });
  });

  it("gives no verdict for a figure nobody knows; without the Bizum alone it says how far the sum goes", async () => {
    await clock("21:20");
    await submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 592.4, was_reset: true }] });
    await move(3, { direction: "out", reason: "supplier", amount: 60 });
    const r = await count(3, { card_total: 310.15, bizum_total: null, counted: 290.85 });
    expect([verdict(r), r.status !== "none" && r.without_bizum]).toEqual([["unknown", ["bizum"], null, null], 322.25]);
    const less = await count(3, { card_total: null, bizum_total: null, counted: 290.85 });
    expect([verdict(less), less.status !== "none" && less.without_bizum]).toEqual([["unknown", ["card", "bizum"], null, null], null]);
    expect(await refusal(submitEntry(db, "cash_count", 3, DAY, { opening_float: 100, card_total: 1, bizum_total: 1, float_left: 1, counted: 1, counted_at: await at(DAY, "21:00"), typed_takings: -1 } as object).catch((e: Error) => Promise.reject({ message: e.name === "ZodError" ? "ZodError" : e.message })))).toBe("ZodError");
  });

  it("is within a euro: fine; and a forgotten payment noted later still counts", async () => {
    await clock("12:00");
    await sell(1, 200, "11:00");
    expect(verdict(await count(1, { counted: 299 }))).toEqual(["ok", [], 300, -1]);
    expect(verdict(await count(1, { counted: 298.99 }))).toEqual(["short", [], 300, -1.01]);
    await move(1, { direction: "out", reason: "other", amount: 1 });
    expect(verdict(await result(1))).toEqual(["ok", [], 299, -0.01]);
  });
});

describe("sales and the count", () => {
  it("a sale after the money was counted is not in it, also when the owner adds the Bizum the next day", async () => {
    await clock("20:45");
    await sell(1, 50, "18:00");
    expect(verdict(await count(1, { bizum_total: null, counted: 150 }))).toEqual(["unknown", ["bizum"], null, null]);
    await clock("20:50");
    await sell(1, 5.2, "20:50");
    const counted = await at(DAY, "20:45");
    await clock("09:00", "2026-12-29");
    const r = await count(1, { counted: 150 }, { counted, actor: "owner" });
    expect(verdict(r)).toEqual(["ok", [], 150, 0]);
    expect(r).toMatchObject({ after_count: { count: 1, total: 5.2, cash: 5.2 }, versions: 2 });
    // The change of the next morning: what was left, and the late customer's coins.
    const info = ClosingInfoSchema.parse((await value<{ closing: unknown }>(db, "public.till_snapshot(1::smallint)")).closing);
    expect(info.days[1].float).toEqual({ amount: 100, day: DAY, after_cash: 5.2, moved: 0, counted_before: true });
  });

  it("waits for the sales the tablet still had to send, and clears when they arrive, without a new count", async () => {
    await clock("20:45");
    await sell(1, 50, "18:30");
    expect(verdict(await count(1, { counted: 155 }, { unsent: 1 }))).toEqual(["unknown", ["unsent_sales"], null, null]);
    await clock("20:55");
    await sell(1, 5, "18:00");
    const r = await result(1);
    expect([verdict(r), r.status !== "none" && [r.versions, r.unsent_sales]]).toEqual([["ok", [], 155, 0], [1, 0]]);
  });
});

describe("what the tickets cannot say", () => {
  it("a till that was off for hours: the scale sold meanwhile, so the takings are missing and there is no verdict", async () => {
    await clock("12:00");
    await sell(1, 200, "11:00");
    await clock("13:00");
    await db.query("insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_at, changed_by) values ('till', 1, true, false, now(), 'owner')");
    await setTills(db, [1], false);
    await clock("21:00");
    const r = await count(1, { counted: 600 });
    expect([verdict(r), r.status !== "none" && r.takings]).toEqual([["unknown", ["takings"], null, null], null]);
    // The owner adds what the scale took: then it can be said.
    await submitEntry(db, "scale_sales", 1, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 300, was_reset: true }], answers: { mixed: "different_sales" } }, { actor: "owner" });
    expect(verdict(await result(1))).toEqual(["ok", [], 600, 0]);
  });

  it("sales made after the money was counted but before the count was sent were among those still to send", async () => {
    await clock("20:40");
    await sell(1, 50, "18:00");
    await clock("20:55");
    const counted = await at(DAY, "20:45");
    expect(verdict(await count(1, { counted: 150 }, { counted, unsent: 1 }))).toEqual(["unknown", ["unsent_sales"], null, null]);
    // A new sale is not the one that was waiting; the one of 20:50 is.
    await clock("20:57");
    await sell(1, 7, "20:57");
    expect(verdict(await result(1))).toEqual(["unknown", ["unsent_sales"], null, null]);
    await sell(1, 5, "20:50");
    expect(verdict(await result(1))).toEqual(["ok", [], 150, 0]);
  });
});

describe("old days", () => {
  it("staff take back a movement only on the days they may write for; the owner up to 30 days", async () => {
    await clock("12:00", day(-20));
    const { event_id } = await submitEntry(db, "cash_movement", 1, day(-20), { direction: "out", reason: "withdrawal", amount: 60 });
    await clock("12:00");
    expect(await refusal(move(1, { cancels: event_id }))).toBe("ENTRY_DAY_NOT_ALLOWED");
    await db.exec("rollback; begin");
    await clock("21:00", day(-1));
    const yesterday = await submitEntry(db, "cash_movement", 1, day(-1), { direction: "out", reason: "withdrawal", amount: 60 });
    await clock("12:00");
    await move(1, { cancels: yesterday.event_id });
    expect(await result(1, day(-1))).toMatchObject({ cash_out: 0 });
  });

  it("the owner takes back one of three weeks ago", async () => {
    await clock("12:00", day(-20));
    const { event_id } = await submitEntry(db, "cash_movement", 1, day(-20), { direction: "out", reason: "withdrawal", amount: 60 });
    await clock("12:00");
    await submitEntry(db, "cash_movement", 1, DAY, { cancels: event_id }, { actor: "owner" });
    expect(await result(1, day(-20))).toMatchObject({ cash_out: 0 });
  });

  it("a drawer is not counted before its day began", async () => {
    await clock("21:00");
    expect(await refusal(count(1, { counted: 150 }, { counted: await at(day(-1), "23:59") }))).toBe("ENTRY_DAY_NOT_ALLOWED");
  });
});

it("a count saved on the wrong day is taken back with its versions; both stay in the owner's month", async () => {
  await clock("21:00", day(-1));
  await count(1, { counted: 200, float_left: 100 }, { day: day(-1) });
  await clock("21:30", day(-1));
  await count(1, { counted: 210, float_left: 110 }, { day: day(-1) });
  const standing = await result(1, day(-1));
  if (standing.status === "none") throw new Error("not counted");
  const undo = () => value(db, "public.void_cash_count($1::uuid)", [standing.count_id]);
  expect([await undo(), await undo()]).toEqual([false, true].map((already_voided) => ({ count_id: standing.count_id, already_voided })));
  expect(await result(1, day(-1))).toMatchObject({ status: "none" });
  const [yesterday] = CashDaysSchema.parse(await value(db, "public.cash_days(1::smallint, $1::date, $1::date)", [day(-1)]));
  expect(yesterday.counts.map((c) => [c.counted, c.voided_at !== null])).toEqual([[200, true], [210, true]]);
  // The next morning knows of no count, as if there had been none.
  await clock("21:00");
  const info = ClosingInfoSchema.parse(await value(db, "public.closing_info(1::smallint, $1::date)", [DAY]));
  expect(info.days[1].float).toEqual({ amount: null, day: null, after_cash: null, moved: null, counted_before: false });
  expect(await refusal(value(db, "public.void_cash_count($1::uuid)", [crypto.randomUUID()]))).toBe("CASH_COUNT_NOT_FOUND");
});

describe("the change of the day before", () => {
  const float = async (d: string) => ClosingInfoSchema.parse(await value(db, "public.closing_info(1::smallint, $1::date)", [d])).days[1].float;

  it("is what the last version of that day's count left; not known if nobody counted", async () => {
    await clock("21:30", day(-2));
    expect(await float(day(-2))).toEqual({ amount: null, day: null, after_cash: null, moved: null, counted_before: false });
    await count(1, { counted: 180, float_left: 80 }, { day: day(-2) });
    await count(1, { counted: 200, float_left: 100 }, { day: day(-2) });
    await clock("21:30");
    expect(await float(day(-1))).toEqual({ amount: 100, day: day(-2), after_cash: 0, moved: 0, counted_before: true });
    expect(await float(DAY)).toEqual({ amount: null, day: day(-1), after_cash: null, moved: null, counted_before: true });
    // And then there is no verdict: yesterday's cash may still be in it.
    await sell(1, 50, "18:00");
    const r = await count(1, { counted: 150 });
    expect([verdict(r)![1], r.status !== "none" && r.previous_day]).toEqual([["previous_count"], day(-1)]);
  });

  it("is that of a day off on which the shop opened and counted all the same", async () => {
    await setOpeningDays(db, 1, EVERY_DAY.filter((w) => w !== 0), day(-60)); // DAY is a Monday
    await clock("21:30", day(-2));
    await count(1, { counted: 200, float_left: 100 }, { day: day(-2) });
    await clock("14:30", day(-1));
    await count(1, { counted: 250, float_left: 60 }, { day: day(-1) });
    await clock("21:30");
    expect(await float(DAY)).toEqual({ amount: 60, day: day(-1), after_cash: 0, moved: 0, counted_before: true });
    await sell(1, 50, "18:00");
    expect(await count(1, { opening_float: 60, counted: 110 })).toMatchObject({ status: "ok", previous_day: day(-1) });
  });

  it("is still there after three weeks closed, less what was taken out meanwhile", async () => {
    await clock("21:00", day(-22));
    await count(1, { counted: 200, float_left: 100 }, { day: day(-22) });
    for (let n = -21; n < 0; n += 1) await db.query("insert into public.shop_closed_days (shop_id, day) values (1, $1)", [day(n)]);
    await clock("12:00", day(-5));
    await submitEntry(db, "cash_movement", 1, day(-5), { direction: "out", reason: "withdrawal", amount: 50 });
    const wrong = await submitEntry(db, "cash_movement", 1, day(-5), { direction: "out", reason: "withdrawal", amount: 20 });
    await submitEntry(db, "cash_movement", 1, day(-5), { cancels: wrong.event_id });
    await clock("21:00");
    expect(await float(DAY)).toEqual({ amount: 50, day: day(-22), after_cash: 0, moved: -50, counted_before: true });
    await sell(1, 50, "18:00");
    expect(await count(1, { opening_float: 50, counted: 100 })).toMatchObject({ status: "ok", previous_day: day(-22) });
    // Had it opened once in between and nobody counted, nobody could say.
    await db.query("delete from public.shop_closed_days where shop_id = 1 and day = $1", [day(-10)]);
    expect(await float(DAY)).toMatchObject({ amount: null, day: day(-10) });
  });
});

it("the owner's month keeps every version of a count and every movement, also those taken back", async () => {
  await clock("21:38");
  await submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 592.4, was_reset: true }] });
  const figures = { card_total: 310.15, bizum_total: 24, counted: 290.85 };
  const shown = (difference: number) => ({ status: "short", missing: [], takings: 592.4, cash_in: 0, cash_out: 0, expected: 290.85 - difference, difference, without_bizum: null });
  await count(3, { ...figures, shown: shown(-67.4) });
  await clock("21:44");
  const { event_id } = await move(3, { direction: "out", reason: "supplier", amount: 60 });
  await clock("21:46");
  await count(3, { ...figures, shown: shown(-7.4) });
  const month = async () => CashDaysSchema.parse(await value(db, "public.cash_days(3::smallint, $1::date, $2::date)", [day(-1), DAY]));
  const [before, today] = await month();
  expect([before.status, before.counts, before.movements]).toEqual(["none", [], []]);
  expect([today.status, today.counts.map((c) => c.shown?.difference), today.movements.map((m) => [m.reason, m.amount, m.cancels])]).toEqual(["short", [-67.4, -7.4], [["supplier", 60, null]]]);
  await move(3, { cancels: event_id });
  expect((await month())[1].movements.map((m) => m.cancels)).toEqual([null, event_id]);
  expect((await month())[1]).toMatchObject({ cash_out: 0, difference: -67.4 });
  expect(await refusal(move(3, { cancels: "99999999-9999-4999-8999-999999999999" }))).toBe("CASH_MOVEMENT_NOT_FOUND");
});

describe("a drawer that fits is never short (decisions 69 to 71)", () => {
  /** 100 at the start; what is in it is what people did, not what the app knows. */
  const seen = (device: string, asOf: string, days: string[] = []) => db.query("select public.till_seen(1::smallint, $1, $2::timestamptz, $3::date[])", [device, asOf, days]);
  const byTickets = { bizum_total: null, bizum_by_tickets: true };
  const filled = { opening_float: null, opening_filled: true };

  it("1. a Bizum sale that comes after the count: «según los tickets» is that answer, not the sum of then", async () => {
    await clock("21:00");
    await sell(1, 50, "12:00");
    expect(await count(1, { ...byTickets, counted: 150 }, { unsent: 1 })).toMatchObject({ status: "unknown", missing: ["unsent_sales"], bizum_total: 0 });
    await clock("21:05");
    await sell(1, 13, "20:59", { payment: "bizum" });
    expect(await result(1)).toMatchObject({ status: "ok", difference: 0, bizum_total: 13, bizum_by_tickets: true, takings: 63 });
    // At the scale people pay by Bizum too, and no ticket says so.
    await submitEntry(db, "scale_sales", 1, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 30, was_reset: true }], answers: { mixed: "different_sales" } }, { actor: "owner" });
    expect(await result(1)).toMatchObject({ status: "unknown", missing: ["bizum"] });
  });

  it("4. an older count that arrives after the owner has taken back a later one is taken back too; a newer one stands", async () => {
    await clock("21:00");
    await sell(1, 50, "12:00");
    const r = await count(1, { counted: 100 });
    if (r.status === "none") throw new Error("not counted");
    await value(db, "public.void_cash_count($1::uuid)", [r.count_id]);
    await clock("21:30");
    const older = await at(DAY, "20:30");
    await count(1, { counted: 90 }, { counted: older, at: older }).catch((err: unknown) => err);
    expect(await result(1)).toEqual({ status: "none", cash_in: 0, cash_out: 0 });
    const [d] = CashDaysSchema.parse(await value(db, "public.cash_days(1::smallint, $1::date, $1::date)", [DAY]));
    expect(d.counts.map((c) => [c.counted, c.voided_at !== null])).toEqual([[90, true], [100, true]]);
    expect(await count(1, { counted: 150 })).toMatchObject({ status: "ok" });
  });

  it("5. yesterday's change put right later: the opening money that was filled in follows it, the one typed does not", async () => {
    await clock("21:00", day(-1));
    await count(1, { counted: 150, float_left: 150 }, { day: day(-1) });
    await clock("21:00");
    await sell(1, 30, "12:00");
    expect(await count(1, { ...filled, counted: 130 })).toMatchObject({ status: "short", difference: -50, opening_float: 150 });
    await count(1, { counted: 150, float_left: 100 }, { day: day(-1), counted: await at(day(-1), "21:00"), actor: "owner" });
    expect(await result(1)).toMatchObject({ status: "ok", difference: 0, opening_float: 100, opening_filled: true });
    // Taken back altogether: nobody knows what was left.
    const yesterday = await result(1, day(-1));
    await value(db, "public.void_cash_count($1::uuid)", [yesterday.status === "none" ? null : yesterday.count_id]);
    expect(await result(1)).toMatchObject({ status: "unknown", missing: ["opening_float"] });
    expect(await count(1, { counted: 80, opening_float: 50 })).toMatchObject({ status: "ok", opening_float: 50 });
  });

  it("6. the drawer's day runs from 06:00 to 06:00: a sale at 00:10 is of the evening that is counted at 00:30", async () => {
    await clock("22:00");
    await sell(1, 50, "12:00");
    await clock("00:30", day(1));
    await sell(1, 10, "00:10", { day: day(1) });
    expect(await count(1, { counted: 160 })).toMatchObject({ status: "ok", difference: 0, takings: 60 });
    await clock("21:00", day(1));
    await sell(1, 30, "12:00", { day: day(1) });
    expect(await count(1, { ...filled, counted: 130 }, { day: day(1) })).toMatchObject({ status: "ok", difference: 0, takings: 30 });
  });

  it("6. a sale after midnight does not make the day off that follows a day nobody counted", async () => {
    await setOpeningDays(db, 1, EVERY_DAY.filter((w) => w !== 2), day(-60)); // Tuesday
    await clock("00:20", day(1));
    await sell(1, 10, "00:10", { day: day(1) });
    await count(1, { counted: 110 });
    await clock("21:00", day(2));
    await sell(1, 30, "12:00", { day: day(2) });
    expect(await count(1, { ...filled, counted: 130 }, { day: day(2) })).toMatchObject({ status: "ok", previous_day: DAY });
  });

  it("a card or a Bizum paid between two figures, and cash taken between two piles, give no verdict; read later, the figure holds it", async () => {
    await clock("21:30");
    await sell(1, 50, "12:00");
    await sell(1, 13, "21:03", { payment: "card" });
    const [read, first, last] = await Promise.all(["21:00", "21:05", "21:10"].map((t) => at(DAY, t)));
    expect(await count(1, { counted: 150, card_at: read, counting_from: first }, { counted: last })).toMatchObject({ status: "unknown", missing: ["sold_meanwhile"] });
    expect(await count(1, { counted: 150, card_total: 13, card_at: first, counting_from: first }, { counted: last })).toMatchObject({ status: "ok" });
    // The terminal is read the next morning: it has the customer who came after the count.
    await sell(1, 7, "21:20", { payment: "card" });
    expect(await count(1, { counted: 150, card_total: 20, card_at: await at(DAY, "21:30"), counting_from: first }, { counted: last })).toMatchObject({ status: "ok", takings: 70 });
    await sell(1, 5, "21:07");
    expect(await count(1, { counted: 155, card_total: 13, card_at: first, counting_from: first }, { counted: last })).toMatchObject({ status: "unknown", missing: ["sold_meanwhile"] });
  });

  it("counted the next day with that day's money in it: neither of the two days gets a verdict", async () => {
    await clock("21:00");
    await sell(1, 50, "12:00");
    await clock("09:00", day(1));
    await sell(1, 10, "08:30", { day: day(1) });
    expect(await count(1, { counted: 160 })).toMatchObject({ status: "unknown", missing: ["counted_late"] });
    await clock("21:00", day(1));
    expect(await count(1, { ...filled, counted: 100 }, { day: day(1) })).toMatchObject({ status: "unknown", missing: ["opening_float"] });
  });

  it("another tablet that worked there: no verdict until it has said, after the count, that it has nothing left", async () => {
    await clock("20:00");
    await sell(1, 50, "12:00", { device: "b" });
    await seen("b", await at(DAY, "20:00"));
    await clock("21:00");
    expect(await count(1, { counted: 163 })).toMatchObject({ status: "unknown", missing: ["silent_tablet"] });
    await clock("21:10");
    await seen("b", await at(DAY, "21:10"), [DAY]);
    expect(await result(1)).toMatchObject({ status: "unknown", missing: ["unsent_entries"] });
    await clock("21:12");
    await sell(1, 13, "20:30", { device: "b" });
    await seen("b", await at(DAY, "21:11"));
    // A poll overtaken by a later one changes nothing.
    await seen("b", await at(DAY, "21:10"), [DAY]);
    expect(await result(1)).toMatchObject({ status: "ok", difference: 0 });
  });

  it("the preview is what the count then comes to, and writes nothing", async () => {
    await clock("21:00");
    await sell(1, 50, "12:00");
    const now = await at(DAY, "21:00");
    const event = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: 1, day: DAY, occurred_at: now, sent_at: now, unsent_sales: 0, payload: { opening_float: 100, card_total: 0, ...byTickets, float_left: null, counted: 142.6, counted_at: now } };
    const preview = CashResultSchema.parse(await value(db, "public.preview_cash_count($1::jsonb)", [JSON.stringify(event)]));
    expect(preview).toMatchObject({ status: "short", difference: -7.4 });
    expect(await result(1)).toMatchObject({ status: "none" });
    await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ ...event, actor: "staff" })]);
    expect(await result(1)).toEqual(preview);
  });
});
