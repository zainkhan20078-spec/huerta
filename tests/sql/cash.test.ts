import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CashDaysSchema, CashResultSchema, ClosingInfoSchema, type CashResult } from "@/lib/closing/types";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, migrationFiles, readSql, recordSale, refusal, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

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
    const event = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: 1, day: DAY, occurred_at: now, sent_at: now, unsent_sales: 0, actor: "staff", payload: { opening_float: 100, card_total: 0, ...byTickets, float_left: null, counted: 142.6, counted_at: now } };
    const preview = CashResultSchema.parse(await value(db, "public.preview_cash_count($1::jsonb)", [JSON.stringify(event)]));
    expect(preview).toMatchObject({ status: "short", difference: -7.4 });
    expect(await result(1)).toMatchObject({ status: "none" });
    await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify(event)]);
    expect(await result(1)).toEqual(preview);
  });
});

describe("a tablet that does not answer (decisions 81 to 83)", () => {
  const byTickets = { bizum_total: null, bizum_by_tickets: true };
  const filled = { opening_float: null, opening_filled: true };
  const seen = async (device: string, o: { shop?: number; days?: string[]; session?: string } = {}) =>
    (await db.query<{ ok: boolean }>("select public.till_seen($1::smallint, $2, now(), $3::date[], $4) as ok", [o.shop ?? 1, device, o.days ?? [], o.session ?? null])).rows[0].ok;
  const on = async (shop: number, device: string, figures: object, o: { day?: string; actor?: "owner"; counted?: string } = {}) => {
    const now = new Date(await value<string>(db, "now()::text")).toISOString();
    const event = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: shop, day: o.day ?? DAY, occurred_at: now, sent_at: now, unsent_sales: 0, device_id: device, actor: o.actor ?? "staff", payload: { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted_at: o.counted ?? now, ...figures } };
    await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify(event)]);
    return event.event_id;
  };
  /** A day of 50 € in cash on one tablet, counted right. */
  const evening = async (n: number, device: string, more: object = {}) => {
    await clock("12:00", day(n));
    await sell(1, 50, "11:00", { day: day(n), device });
    await seen(device);
    await clock("21:00", day(n));
    await seen(device);
    return on(1, device, { ...(n === 0 ? {} : filled), ...byTickets, counted: 150, ...more }, { day: day(n) });
  };
  const said = async (n: number) => {
    const r = await result(1, day(n));
    return r.status === "none" ? null : [r.status, r.missing.join()];
  };
  const OK = ["ok", ""];
  const SILENT = ["unknown", "silent_tablet"];

  it("1. a replaced tablet is asked about for one evening, and one answer brings the result", async () => {
    await evening(0, "old");
    const count = await evening(1, "new");
    expect([await said(0), await said(1)]).toEqual([OK, SILENT]);
    expect(await result(1, day(1))).toMatchObject({ silent: { count: 1 }, others_used: null });
    await value(db, "public.answer_silent_tablet($1::uuid, 'used')", [count]);
    expect([await said(1), (await result(1, day(1)) as { others_used: boolean }).others_used]).toEqual([SILENT, true]);
    await value(db, "public.answer_silent_tablet($1::uuid, 'unused')", [count]);
    expect(await said(1)).toEqual(OK);
    for (let n = 2; n < 6; n += 1) {
      await evening(n, "new");
      expect(await said(n)).toEqual(OK);
    }
  });

  it("1. storage emptied every day: the answer goes with the count, and the result is there at once", async () => {
    for (let n = 0; n < 5; n += 1) {
      await evening(n, `id-${n}`, n === 0 ? {} : { others_used: false });
      expect(await said(n)).toEqual(OK);
    }
  });

  it("1. a phone that only looked is no tablet; one that moved to another shop is asked about once", async () => {
    await evening(0, "A");
    await clock("18:00", day(1));
    await seen("phone");
    await evening(1, "A");
    expect(await said(1)).toEqual(OK);
    await evening(2, "moved");
    await seen("moved", { shop: 2 });
    await evening(3, "A", { others_used: false });
    expect(await said(3)).toEqual(OK);
    await evening(4, "A");
    expect(await said(4)).toEqual(OK);
  });

  it("«ya no se usa» takes it out on every day, until it works there again", async () => {
    await evening(0, "old");
    const count = await evening(1, "new");
    await value(db, "public.answer_silent_tablet($1::uuid, 'retired')", [count]);
    expect(await said(1)).toEqual(OK);
    await clock("11:00", day(2));
    await sell(1, 5, "10:00", { day: day(2), device: "old" });
    await evening(2, "new", { counted: 155 });
    expect(await said(2)).toEqual(SILENT);
  });

  it("one without a network for days is asked about, until somebody answers; then not again unless something of it arrives", async () => {
    await evening(0, "B");
    await evening(1, "A", { others_used: true });
    await evening(2, "A");
    await evening(3, "A");
    expect([await said(1), await said(2), await said(3)]).toEqual([SILENT, SILENT, SILENT]);
    const count = await evening(4, "A", { others_used: false });
    // Said once, it holds for the evenings before too, and for those to come.
    expect([await said(1), await said(3), await said(4)]).toEqual([OK, OK, OK]);
    expect(count).toEqual(expect.any(String));
    await evening(5, "A");
    expect(await said(5)).toEqual(OK);
    await clock("22:00", day(5));
    await sell(1, 5, "20:00", { day: day(4), device: "B" });
    expect(await said(5)).toEqual(SILENT);
  });

  it("«No» does not hold against the tablet itself: what it still sends is waited for", async () => {
    await evening(0, "B");
    await evening(1, "A", { others_used: false, counted: 170 });
    expect(await said(1)).toEqual(["over", ""]);
    await clock("22:00", day(1));
    await sell(1, 13, "20:00", { day: day(1), device: "B" });
    expect(await said(1)).toEqual(SILENT);
    await sell(1, 7, "20:05", { day: day(1), device: "B" });
    await seen("B");
    expect(await said(1)).toEqual(OK);
  });

  describe("a wrong «No» put right by the owner (decision 85)", () => {
    const answer = (count: string, what: "used" | "unused") => value(db, "public.answer_silent_tablet($1::uuid, $2)", [count, what]);
    const answered = async (n: number) => ((await result(1, day(n))) as { answered?: { count: number } | null }).answered?.count ?? null;

    it("said by the staff with the count: «Sí» takes it back, on this evening and on those it covered", async () => {
      await evening(0, "B");
      const wrong = await evening(1, "A", { others_used: false });
      await evening(2, "A");
      expect([await said(1), await answered(1), await said(2), await answered(2)]).toEqual([OK, 1, OK, 1]);
      await answer(wrong, "used");
      expect([await said(1), await answered(1), await said(2), await answered(2)]).toEqual([SILENT, null, SILENT, null]);
      expect(await result(1, day(1))).toMatchObject({ others_used: true, silent: { count: 1 } });
      // And right again once the tablet has spoken.
      await seen("B");
      expect([await said(1), await answered(1)]).toEqual([OK, null]);
    });

    it("can be done from an evening on which nobody was asked, and «No» again brings the result back", async () => {
      await evening(0, "B");
      await evening(1, "A", { others_used: false });
      const covered = await evening(2, "A");
      await answer(covered, "used");
      expect(await said(2)).toEqual(SILENT);
      await answer(covered, "unused");
      expect([await said(2), await answered(2)]).toEqual([OK, 1]);
    });

    it("the Bizum the tablet adds the next morning does not bring the wrong «No» back", async () => {
      await evening(0, "B");
      const first = await evening(1, "A", { others_used: false });
      const counted = new Date(await value<string>(db, "(select counted_at::text from public.cash_counts where id = $1)", [first])).toISOString();
      await answer(first, "used");
      await clock("08:00", day(2));
      await on(1, "A", { ...filled, bizum_total: 0, counted: 150, others_used: false, others_at: counted, corrects: first }, { day: day(1), counted });
      expect([await said(1), (await result(1, day(1)) as { versions: number }).versions]).toEqual([SILENT, 2]);
    });

    /** Another version of a count, as «Corregir» sends it. `said`: [used, when]. */
    const again = async (count: string, n: number, said: readonly [boolean, string] | null, o: { actor?: "owner"; counted?: number } = {}) => {
      const counted = new Date(await value<string>(db, "(select counted_at::text from public.cash_counts where id = $1)", [count])).toISOString();
      return on(1, "A", { ...filled, ...byTickets, counted: o.counted ?? 150, corrects: count, ...(said ? { others_used: said[0], others_at: said[1] } : {}) }, { day: day(n), counted, actor: o.actor });
    };
    const used = async (n: number) => (await result(1, day(n)) as { others_used: boolean | null }).others_used;

    it("a second count with its own older «No» that arrives after his «Sí» gives no verdict", async () => {
      await evening(0, "B");
      const first = await evening(1, "A", { others_used: false });
      await clock("22:00", day(1));
      await answer(first, "used");
      await clock("22:30", day(1));
      const earlier = await at(day(1), "21:10");
      await on(1, "A", { ...filled, ...byTickets, counted: 120, others_used: false, others_at: earlier }, { day: day(1), counted: earlier });
      expect(await said(1)).toEqual(SILENT);
      // Said by him, of that count, it holds.
      await answer((await result(1, day(1)) as { count_id: string }).count_id, "unused");
      expect((await said(1))![0]).toBe("short");
    });

    it("an answer copied along with a correction is nobody's new word, whoever saves it", async () => {
      await evening(0, "B");
      const first = await evening(1, "A", { others_used: false });
      const then = await at(day(1), "21:00");
      await clock("22:00", day(1));
      await answer(first, "used");
      await clock("22:05", day(1));
      const stale = await again(first, 1, [false, then], { actor: "owner" });
      expect([await said(1), await used(1)]).toEqual([SILENT, true]);
      // Nor is a new one of the staff any use against his (decision 93).
      await clock("22:10", day(1));
      await again(stale, 1, [false, await at(day(1), "22:10")]);
      expect([await said(1), await used(1)]).toEqual([SILENT, true]);
    });

    it("the owner adds the Bizum with the staff's answer in the form: it stays theirs, and their next one counts", async () => {
      await evening(0, "B");
      const first = await evening(1, "A", { others_used: true });
      const then = await at(day(1), "21:00");
      await clock("21:30", day(1));
      const second = await again(first, 1, [true, then], { actor: "owner" });
      expect(await said(1)).toEqual(SILENT);
      await clock("21:40", day(1));
      const third = await again(second, 1, [false, await at(day(1), "21:40")]);
      expect(await said(1)).toEqual(OK);
      // And «Sí» after a «No»: no verdict, here or on the evening after.
      await clock("21:50", day(1));
      await again(third, 1, [true, await at(day(1), "21:50")]);
      expect(await said(1)).toEqual(SILENT);
      await evening(2, "A");
      expect(await said(2)).toEqual(SILENT);
    });

    it("«ya no se usa» also after a «No»", async () => {
      await evening(0, "B");
      const count = await evening(1, "A", { others_used: false });
      await value(db, "public.answer_silent_tablet($1::uuid, 'retired')", [count]);
      expect([await said(1), await answered(1)]).toEqual([OK, null]);
      expect(await value(db, "(select retired_at is not null from public.till_devices where device_id = 'B')")).toBe(true);
    });

    it("a «No» of another evening, said before and arriving after, or said later, leaves his word on this one", async () => {
      await evening(0, "B");
      const count = await evening(1, "A");
      await clock("22:00", day(1));
      await answer(count, "used");
      const at21 = await at(day(1), "21:30");
      await clock("21:00", day(2));
      await on(1, "A", { ...filled, ...byTickets, counted: 100, others_used: false, others_at: at21 }, { day: day(2) });
      await evening(3, "A");
      expect([await said(1), await said(3)]).toEqual([SILENT, SILENT]);
      // Not on another evening either (decision 93), until he says so there.
      const four = await evening(4, "A", { others_used: false });
      expect([await said(1), await said(3), await said(4)]).toEqual([SILENT, SILENT, SILENT]);
      await answer(four, "unused");
      expect([await said(1), await said(3), await said(4)]).toEqual([SILENT, OK, OK]);
    });

    describe("once the owner has answered, only he changes it, or the tablet itself (decision 93)", () => {
      const SHORT = ["short", ""];
      const who = async (n: number) => {
        const r = await result(1, day(n));
        if (r.status === "none") return null;
        const word = (w: { used: boolean; at: string } | null | undefined) => (w ? [w.used, new Date(w.at).toISOString()] : null);
        return { asked: r.asked?.count ?? null, owner: word(r.owner_said), shop: word(r.shop_said) };
      };
      const iso = async (n: number, time: string) => new Date(await at(day(n), time)).toISOString();
      /** Shop 1 with B silent since the day before, and 50 € gone, or none. */
      const silent = async (counted: number) => {
        await evening(0, "B");
        return evening(1, "A", { counted });
      };

      it("his «No»: «Faltan» stays, whatever the shop says, on that count, on a new one and on another evening", async () => {
        const first = await silent(100);
        await clock("22:00", day(1));
        await answer(first, "unused");
        expect([await said(1), await who(1)]).toEqual([SHORT, { asked: null, owner: [false, await iso(1, "22:00")], shop: null }]);
        await clock("22:10", day(1));
        await again(first, 1, [true, await at(day(1), "22:10")], { counted: 100 });
        expect([await said(1), await who(1), await used(1)]).toEqual([SHORT, { asked: null, owner: [false, await iso(1, "22:00")], shop: [true, await iso(1, "22:10")] }, false]);
        // Counted anew, no correction.
        await clock("22:20", day(1));
        await on(1, "A", { ...filled, ...byTickets, counted: 100, others_used: true }, { day: day(1) });
        expect(await said(1)).toEqual(SHORT);
        await evening(2, "A", { others_used: true });
        expect([await said(1), await said(2)]).toEqual([SHORT, OK]);
        expect(await who(1)).toMatchObject({ shop: [true, await iso(2, "21:00")] });
      });

      it("his «Sí»: no «Cuadra» comes back, and the shop is not asked; an evening before his answer included", async () => {
        const first = await silent(150);
        const second = await evening(2, "A");
        expect((await who(1))!.asked).toBe(1);
        await clock("22:00", day(2));
        await answer(second, "used");
        expect([await said(1), await said(2), (await who(1))!.asked]).toEqual([SILENT, SILENT, null]);
        await clock("22:10", day(2));
        await again(first, 1, [false, await at(day(2), "22:10")]);
        await on(1, "A", { ...filled, ...byTickets, counted: 150, others_used: false }, { day: day(2) });
        expect([await said(1), await said(2)]).toEqual([SILENT, SILENT]);
        expect(await who(2)).toEqual({ asked: null, owner: [true, await iso(2, "22:00")], shop: [false, await iso(2, "22:10")] });
        // He changes his mind, where he likes.
        await clock("22:20", day(2));
        await answer((await result(1, day(2)) as { count_id: string }).count_id, "unused");
        expect([await said(1), await said(2)]).toEqual([OK, OK]);
      });

      it("the staff's word that waited on a tablet moves nothing, said before his or after; told is only what was said after", async () => {
        const first = await silent(100);
        await clock("22:00", day(1));
        await answer(first, "unused");
        await clock("23:00", day(1));
        await again(first, 1, [true, await at(day(1), "21:30")], { counted: 100 });
        expect([await said(1), (await who(1))!.shop]).toEqual([SHORT, null]);
        await again(first, 1, [true, await at(day(1), "22:30")], { counted: 100 });
        expect([await said(1), (await who(1))!.shop]).toEqual([SHORT, [true, await iso(1, "22:30")]]);
      });

      it("the tablet itself: a sale of it ends his «No», its word ends both, and then the shop is asked again", async () => {
        const first = await silent(100);
        await clock("22:00", day(1));
        await answer(first, "unused");
        await clock("22:05", day(1));
        await sell(1, 13, "20:00", { day: day(1), device: "B" });
        expect([await said(1), (await who(1))!.asked]).toEqual([SILENT, 1]);
        await clock("22:06", day(1));
        await seen("B");
        expect((await result(1, day(1)) as { difference: number }).difference).toBe(-63);
        // The next evening it is silent anew: whatever he said before is over.
        await evening(2, "A", { others_used: false });
        expect([(await said(2))![1], (await who(2))!.owner]).toEqual(["", null]);
      });

      it("a sale that comes in after his «Sí» is no «No»: it is waited for until the tablet says that this was all", async () => {
        const first = await silent(163);
        await clock("22:00", day(1));
        await answer(first, "used");
        await sell(1, 13, "20:00", { day: day(1), device: "B" });
        await clock("22:05", day(1));
        await again(first, 1, [false, await at(day(1), "22:05")], { counted: 163 });
        expect(await said(1)).toEqual(SILENT);
        await seen("B");
        expect(await said(1)).toEqual(OK);
      });

      it("said with his own session at a till it is his too, just after the same word of the shop as well; the same entry twice is one", async () => {
        const first = await silent(100);
        await clock("22:00", day(1));
        const theirs = await again(first, 1, [false, await at(day(1), "22:00")], { counted: 100 });
        await clock("22:01", day(1));
        await again(theirs, 1, [false, await at(day(1), "22:01")], { counted: 100, actor: "owner" });
        await clock("22:10", day(1));
        const later = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: 1, day: day(1), occurred_at: await at(day(1), "22:10"), sent_at: await at(day(1), "22:10"), actor: "staff", device_id: "A", payload: { ...filled, ...byTickets, card_total: 0, float_left: 100, counted: 100, counted_at: await at(day(1), "22:09"), others_used: true, owner_used: true, actor: "owner" } };
        for (const duplicate of [false, true]) expect(await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify(later)])).toMatchObject({ duplicate });
        expect([await said(1), await who(1)]).toEqual([SHORT, { asked: null, owner: [false, await iso(1, "22:01")], shop: [true, await iso(1, "22:10")] }]);
      });

      it("the preview says the same before anything is stored: the shop's answer moves nothing, his does", async () => {
        const first = await silent(100);
        await clock("22:00", day(1));
        await answer(first, "unused");
        const now = await at(day(1), "22:05");
        await clock("22:05", day(1));
        const ask = async (actor: string, others_used: boolean) => CashResultSchema.parse(await value(db, "public.preview_cash_count($1::jsonb)", [JSON.stringify({ event_id: crypto.randomUUID(), shop_id: 1, day: day(1), occurred_at: now, sent_at: now, device_id: "A", actor, payload: { ...filled, ...byTickets, card_total: 0, float_left: 100, counted: 100, counted_at: now, others_used } })]));
        expect(await ask("staff", true)).toMatchObject({ status: "short", difference: -50 });
        expect(await ask("owner", true)).toMatchObject({ status: "unknown", missing: ["silent_tablet"], asked: null });
        expect(await said(1)).toEqual(SHORT);
      });

      it.each([true, false])("the shop's «No» stays the shop's, though an older version arrived after it: upgrade %s, or run once more", async (upgrade) => {
        const first = await silent(150);
        const counted = await at(day(1), "21:00");
        await clock("22:00", day(1));
        const no = await again(first, 1, [false, await at(day(1), "22:00")]);
        await clock("22:30", day(1));
        const late = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: 1, day: day(1), occurred_at: await at(day(1), "21:30"), sent_at: await at(day(1), "22:30"), actor: "staff", device_id: "C", payload: { ...filled, ...byTickets, card_total: 0, float_left: 100, counted: 150, counted_at: counted, corrects: no } };
        await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify(late)]);
        if (upgrade) await db.exec("set constraints all immediate; alter table public.cash_counts drop column owner_at cascade, drop column owner_used");
        await db.exec("set constraints all immediate");
        await db.exec(readSql(migrationFiles().find((f) => f.includes("20261231200000"))!));
        expect([await said(1), (await who(1))!.owner]).toEqual([OK, null]);
        await clock("22:40", day(1));
        await again(first, 1, [true, await at(day(1), "22:40")]);
        expect(await said(1)).toEqual(SILENT);
      });

      it("of each side the word said last stands, in whatever order they arrive", async () => {
        const first = await silent(150);
        await clock("23:00", day(1));
        await again(first, 1, [true, await at(day(1), "21:30")]);
        await again(first, 1, [false, await at(day(1), "21:10")]);
        expect([await said(1), await used(1)]).toEqual([SILENT, true]);
        await again(first, 1, [false, await at(day(1), "22:00")]);
        await again(first, 1, [true, await at(day(1), "21:50")]);
        expect([await said(1), await used(1)]).toEqual([OK, false]);
        // A later «Sí» of the shop at another count takes its own «No» back here too.
        await evening(2, "A", { others_used: true });
        expect(await said(1)).toEqual(SILENT);
        // His: from his phone, on which an older one waited.
        await again(first, 1, [true, await at(day(2), "20:50")], { actor: "owner" });
        await again(first, 1, [false, await at(day(2), "20:40")], { actor: "owner" });
        expect([await said(1), (await who(1))!.owner]).toEqual([SILENT, [true, await iso(2, "20:50")]]);
      });

      it("another tablet, of which he has said nothing, is still asked about", async () => {
        const first = await silent(150);
        await clock("22:00", day(1));
        await answer(first, "used");
        await clock("22:30", day(1));
        await seen("C");
        await db.query("update public.till_devices set seen_at = seen_at - interval '3 hours' where device_id = 'C'");
        await sell(1, 5, "19:00", { day: day(1), device: "C" });
        expect(await result(1, day(1))).toMatchObject({ silent: { count: 2 }, asked: { count: 1 }, others_used: null });
        await again(first, 1, [false, await at(day(1), "22:30")]);
        expect(await result(1, day(1))).toMatchObject({ silent: { count: 1 }, asked: null, missing: ["silent_tablet"] });
      });

      it("what he answered before this release is his, also in the versions that took it along; run twice it stays so", async () => {
        const first = await silent(100);
        await clock("22:00", day(1));
        // As 20261230400000 wrote it: over the shop's, now().
        await db.query("update public.cash_counts set others_used = false, others_at = now() where id = $1", [first]);
        await db.query("update public.till_devices set answered_at = now() where device_id = 'B'");
        await db.query("insert into public.cash_counts (id, shop_id, day, counted_at, made_at, counted, opening_filled, card_total, bizum_by_tickets, float_left, device_id, others_used, others_at) select gen_random_uuid(), shop_id, day, counted_at, now() + interval '1 minute', counted, opening_filled, card_total, bizum_by_tickets, float_left, device_id, others_used, others_at from public.cash_counts where id = $1", [first]);
        await db.exec("set constraints all immediate; alter table public.cash_counts drop column owner_at cascade, drop column owner_used");
        const release = readSql(migrationFiles().find((f) => f.includes("20261231200000"))!);
        for (let i = 0; i < 2; i += 1) {
          await db.exec(release);
          expect(await who(1)).toEqual({ asked: null, owner: [false, await iso(1, "22:00")], shop: null });
        }
        await clock("22:10", day(1));
        await on(1, "A", { ...filled, ...byTickets, counted: 100, others_used: true }, { day: day(1) });
        expect(await said(1)).toEqual(SHORT);
      });
    });
  });

  it("2. a shop on its scale that counts the next day at noon: neither «over» nor, that evening, «short»", async () => {
    const total = (d: string, eur: number) => submitEntry(db, "scale_sales", 3, d, { day_from: d, scales: [{ scale_no: 1, printed_total: eur, was_reset: true }] });
    await clock("21:20");
    await total(DAY, 300);
    await clock("12:00", day(1));
    await on(3, "S", { counted: 480 });
    expect(await result(3)).toMatchObject({ status: "unknown", missing: ["counted_late"] });
    await clock("21:00", day(1));
    await total(day(1), 310);
    await on(3, "S", { ...filled, counted: 330 }, { day: day(1) });
    expect(await result(3, day(1))).toMatchObject({ status: "unknown", missing: ["opening_float"] });
    // On a day off nothing is sold: what is counted then is still of the evening before.
    await db.query("insert into public.shop_closed_days (shop_id, day) values (3, $1)", [day(2)]);
    await clock("12:00", day(2));
    await on(3, "S", { opening_float: 100, counted: 410 }, { day: day(1) });
    expect(await result(3, day(1))).toMatchObject({ status: "ok" });
  });

  it("3. the owner who adds the Bizum at night asks nothing of a tablet that is off by then", async () => {
    await clock("21:20");
    await submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 300, was_reset: true }] });
    const count = await on(3, "S", { card_total: 100, bizum_total: null, counted: 280 });
    await clock("21:40");
    await seen("S", { shop: 3 });
    await clock("22:30");
    const now = await at(DAY, "22:30");
    await seen("O", { shop: 3 });
    await on(3, "O", { card_total: 100, card_at: now, bizum_total: 20, bizum_at: now, counted: 280, corrects: count }, { actor: "owner" });
    expect(await result(3)).toMatchObject({ status: "ok", missing: [] });
  });

  const preview = async (more: object, payload: object = {}) => {
    const now = new Date(await value<string>(db, "now()::text")).toISOString();
    return value(db, "public.preview_cash_count($1::jsonb)", [JSON.stringify({ event_id: crypto.randomUUID(), shop_id: 1, day: DAY, occurred_at: now, sent_at: now, actor: "staff", payload: { opening_float: 0, card_total: 0, bizum_total: 0, float_left: 0, counted: 0, counted_at: now, ...payload }, ...more })]);
  };

  /** The code; what was refused leaves the rest of the test as it was. */
  const refused = async (work: () => Promise<unknown>) => {
    await db.exec("savepoint before");
    const code = await refusal(work());
    await db.exec("rollback to savepoint before");
    return code;
  };

  it("4. the preview tells of no day for which the count itself would not be taken", async () => {
    await clock("21:00");
    const long = await at(day(-31), "21:00");
    expect(await refused(() => preview({ day: day(-5) }))).toBe("ENTRY_DAY_NOT_ALLOWED");
    expect(await refused(() => preview({ day: day(1) }))).toBe("ENTRY_DAY_NOT_ALLOWED");
    expect(await refused(() => preview({ occurred_at: long }))).toBe("ENTRY_TOO_OLD");
    await preview({ day: day(-1) });
    await preview({ day: day(-5), actor: "owner" });
    expect(await refused(() => preview({ day: day(-31), actor: "owner" }))).toBe("ENTRY_DAY_NOT_ALLOWED");
  });

  it("5. a correction of a count that the owner took back is refused, also in the preview; counted anew it stands", async () => {
    const corrects = await evening(0, "A", { card_total: null });
    await value(db, "public.void_cash_count($1::uuid)", [corrects]);
    await clock("21:10");
    expect(await refused(() => preview({}, { corrects }))).toBe("CASH_COUNT_TAKEN_BACK");
    expect(await refused(() => on(1, "A", { ...byTickets, counted: 150, corrects }))).toBe("CASH_COUNT_TAKEN_BACK");
    await on(1, "A", { ...byTickets, counted: 150 });
    expect(await said(0)).toEqual(OK);
  });

  it("one session names five new tablets a day at most, and those that only looked go after a week", async () => {
    await clock("09:00");
    const names = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => seen(`x${n}`, { session: "s" })));
    expect(names).toEqual([true, true, true, true, true, false]);
    expect([await seen("x1", { session: "s" }), await seen("y", { session: "other" })]).toEqual([true, true]);
    await sell(1, 50, "08:30", { device: "x1" });
    await clock("09:00", day(9));
    await seen("z", { session: "s" });
    const left = await db.query<{ device_id: string }>("select device_id from public.till_devices where shop_id = 1 order by 1");
    expect(left.rows.map((r) => r.device_id)).toEqual(["x1", "z"]);
  });
});
