import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { scaleQuestion } from "@/lib/closing/questions";
import { ClosingInfoSchema } from "@/lib/closing/types";
import { ShopDaysSchema } from "@/lib/shop-day";
import { addDays } from "@/lib/time";
import { SCALE_CASES } from "../fixtures/question-cases";
import { createProduct, createTestDb, EVERY_DAY, expectRpcError, madridInstant, recordSale, refusal, rows, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/** Migration 20261230300000: what Shop 3's scales took, typed at closing. It is 21:30 on Monday 28 December. */
const DAY = "2026-12-28";
const day = (n: number) => addDays(DAY, n);
let db: PGlite;
const at = (d: string, time: string) => madridInstant(db, d, time);

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec("delete from public.scale_reports; delete from public.scale_bookings; delete from public.till_events; delete from public.shop_closed_days");
  await setNow(db, await at(DAY, "21:30"));
  await setTills(db, [1]);
  await setOpeningDays(db, 3, EVERY_DAY, day(-60));
});

const scale = (printed_total: number, o: object = {}) => ({ scale_no: 1, printed_total, was_reset: true, ...o });
/** The total of one evening, or of the days since `from`. */
const type = (d: string, scales: object[], o: { from?: string; answers?: object; replaces?: string; at?: string; actor?: "owner" } = {}) =>
  submitEntry(db, "scale_sales", 3, d, { day_from: o.from ?? d, scales, ...(o.answers ? { answers: o.answers } : {}), ...(o.replaces ? { replaces: o.replaces } : {}) }, { at: o.at, actor: o.actor });
const shopDay = async (d: string) => ShopDaysSchema.parse(await value(db, "public.shop_day_sales($1::date, $1::date)", [d])).find((s) => s.shop_id === 3)!;
const info = async () => ClosingInfoSchema.parse((await value<{ closing: unknown }>(db, "public.till_snapshot(3::smallint)")).closing);

it("the server asks what the tablet asks, in every shared case", async () => {
  for (const c of SCALE_CASES) {
    await db.exec("delete from public.scale_reports; delete from public.scale_bookings");
    for (const before of [...new Set(c.history.map((h) => h.before))].sort((a, b) => b - a)) {
      const scales = c.history.filter((h) => h.before === before).map((h) => (h.total === null ? { scale_no: h.scale, unused: true } : { scale_no: h.scale, printed_total: h.total, was_reset: h.reset ?? true }));
      const answers = { includes_previous: "only_today", skipped_day: "only_today", much_higher: "yes", much_lower: "yes", repeat: "yes_today", scale_missing: "gone" };
      await type(day(-before), scales, { at: await at(day(-before), "21:30"), answers });
    }
    const payload = { day_from: day(-(c.from ?? 0)), scales: [...c.scales], answers: c.answers };
    const tablet = scaleQuestion(payload, DAY, await info());
    const server = await type(DAY, payload.scales, { from: payload.day_from, answers: payload.answers }).then(() => null, (err: { message: string; detail?: string }) => (err.message === "ANSWER_NEEDED" ? JSON.parse(err.detail!) : err));
    expect([c.name, tablet?.question ?? null, server?.question ?? null]).toEqual([c.name, c.asks, c.asks]);
    if (tablet) expect([c.name, server.data]).toEqual([c.name, expect.objectContaining(tablet.data)]);
  }
});

describe("a total of several days", () => {
  it("is replaced only by one that ends on the same day", async () => {
    await type(DAY, [scale(1250)], { from: day(-2) });
    expect(await refusal(type(day(-2), [scale(400)], { actor: "owner" }))).toBe("INVALID_PAYLOAD");
    expect(await shopDay(DAY)).toMatchObject({ state: "total", revenue: 1250, covers_from: day(-2) });
    const [{ id }] = await rows<{ id: string }>(db, "select id from public.scale_bookings where replaced_at is null");
    await type(DAY, [scale(1205)], { from: day(-2), replaces: id });
    expect(await shopDay(DAY)).toMatchObject({ revenue: 1205 });
  });

  it("names the evenings without a total since the last one, not Christmas or Sunday, and at most what one total can reach", async () => {
    await setOpeningDays(db, 3, EVERY_DAY.filter((w) => w !== 0), day(-60));
    await db.query("insert into public.calendar_events (event_date, event_name, shops_closed) values ('2026-12-25', 'Navidad', true)");
    await type("2026-12-22", [scale(600)], { at: await at("2026-12-22", "21:30") });
    const without = ["2026-12-23", "2026-12-24", "2026-12-26"];
    expect((await info()).days_without_total).toEqual(without);
    expect(await refusal(type(DAY, [scale(2400)]))).toEqual({ question: "skipped_day", data: { day: without[0], days: without } });
    // "Sí, desde el miércoles 23": 480 a day is nothing odd.
    await type(DAY, [scale(2400)], { from: without[0] });
    expect((await info()).days_without_total).toEqual(without); // as of today; today's own total covers them
    expect((await Promise.all(["2026-12-23", "2026-12-25", "2026-12-27", DAY].map(shopDay))).map((d) => [d.state, d.revenue])).toEqual([["total", null], ["closed", null], ["closed", null], ["total", 2400]]);
    // Nobody has said when the shop opens: the list is not known.
    await db.exec("update public.shops set closed_weekdays = null, closed_weekdays_since = null where id = 3; delete from public.calendar_events");
    expect((await info()).days_without_total).toBeNull();
  });
});

describe("putting a total right", () => {
  it("staff do it the same evening, until 06:00; later only the owner; what stood before is kept", async () => {
    const first = await type(DAY, [scale(592.4)], { at: await at(DAY, "21:12") });
    await setNow(db, await at("2026-12-29", "00:10"));
    const right = await type(DAY, [scale(595.6)], { replaces: first.event_id, answers: { repeat: "yes_today" } });
    await setNow(db, await at("2026-12-29", "06:01"));
    expect(await refusal(type(DAY, [scale(600)], { replaces: right.event_id }))).toBe("OWNER_ONLY");
    const overview = ClosingInfoSchema.parse(await value(db, "public.closing_info(3::smallint, $1::date)", [DAY]));
    const booking = overview.days[1].booking!;
    expect([booking.takings, booking.day_to, new Date(booking.made_at).toISOString()]).toEqual([595.6, DAY, new Date(await at("2026-12-29", "00:10")).toISOString()]);
    expect(booking.earlier.map((e) => [e.takings, new Date(e.made_at).toISOString()])).toEqual([[592.4, new Date(await at(DAY, "21:12")).toISOString()]]);
    await type(DAY, [scale(600)], { replaces: right.event_id, actor: "owner" });
    expect((await shopDay(DAY)).revenue).toBe(600);
  });

  it("is refused where the next closing takes this total off and would fall below zero", async () => {
    const saturday = await type(day(-1), [scale(612.4, { was_reset: false })], { at: await at(day(-1), "21:30") });
    await type(DAY, [scale(1204.8, { deducts: true })]);
    expect((await shopDay(DAY)).revenue).toBe(592.4);
    expect(await refusal(type(day(-1), [scale(1300, { was_reset: false })], { replaces: saturday.event_id, actor: "owner", at: await at(DAY, "21:31") }))).toBe("SCALE_TOTAL_IN_USE");
    await type(day(-1), [scale(600, { was_reset: false })], { replaces: saturday.event_id, actor: "owner", at: await at(DAY, "21:31") });
    expect((await shopDay(DAY)).revenue).toBe(604.8); // the next day follows
  });
});

it("a day the tablet sold is the owner's to complete, and says so in its own words", async () => {
  const apple = await createProduct(db, { name: "Manzana" });
  await db.exec("begin");
  try {
    await recordSale(db, { shopId: 3, items: [{ product_id: apple, grams_sold: 1000, price_per_kg: 2 }] });
    await db.exec("savepoint a");
    expect(await refusal(type(DAY, [scale(100)]))).toBe("SCALE_DAY_HAS_TICKETS");
    await db.exec("rollback to a");
    expect(await refusal(type(DAY, [scale(100)], { actor: "owner" }))).toMatchObject({ question: "mixed" });
    await db.exec("rollback to a");
    await type(DAY, [scale(100)], { actor: "owner", answers: { mixed: "different_sales" } });
    expect(await shopDay(DAY)).toMatchObject({ state: "total", revenue: 102 });
  } finally {
    await db.exec("rollback");
  }
});

it("a day with a total is a day the shop opened", async () => {
  await type(DAY, [scale(592.4)]);
  await expectRpcError(value(db, "public.mark_shop_not_opened(3::smallint, $1::date, true)", [DAY]), "DAY_HAS_TICKETS");
});

it("takes no products of the scale yet: they would make a day look known to the gram", async () => {
  const products = { articles: 1, amount: 20, rows: [{ product_id: await createProduct(db, { name: "Pera" }), grams: 1000, amount: 20 }] };
  expect(await refusal(type(DAY, [scale(592.4, { products })]))).toBe("INVALID_PAYLOAD");
});
