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

describe("an evening typed when a later one is already there", () => {
  /** The money of the evenings, oldest first. null = nobody has typed it. */
  const money = async (...days: string[]) => (await Promise.all(days.map(shopDay))).map((d) => d.revenue);
  const THREE = [day(-2), day(-1), DAY];
  /** The 26th prints 100, the 28th 400. The 27th, when it comes, prints 250. */
  const around = async (cleared: boolean) => {
    await type(day(-2), [scale(100, { was_reset: cleared })], { at: await at(day(-2), "21:30") });
    await type(DAY, [scale(400, cleared ? {} : { deducts: true })], { answers: { skipped_day: "only_today", includes_previous: "only_today" } });
  };

  it("not cleared: the later one takes this total off and no longer the older one, so the evenings add up to the paper", async () => {
    await around(false);
    expect(await money(...THREE)).toEqual([100, null, 300]);
    const added = await type(day(-1), [scale(250, { deducts: true, was_reset: false })], { actor: "owner" });
    expect(await money(...THREE)).toEqual([100, 150, 150]);
    // Its amount can be put right, and the later one follows; that it was cleared cannot be true.
    const right = await type(day(-1), [scale(260, { deducts: true, was_reset: false })], { actor: "owner", replaces: added.event_id });
    expect(await money(...THREE)).toEqual([100, 160, 140]);
    expect(await refusal(type(day(-1), [scale(260, { deducts: true })], { actor: "owner", replaces: right.event_id }))).toBe("SCALE_TOTAL_IN_USE");
  });

  it("the same when it was typed that evening on another tablet and arrives late", async () => {
    await around(false);
    await type(day(-1), [scale(250, { deducts: true, was_reset: false })], { at: await at(day(-1), "21:30") });
    expect(await money(...THREE)).toEqual([100, 150, 150]);
  });

  it("cleared: then the later paper can hold nothing older, and one of the two is wrong", async () => {
    await around(false);
    expect(await refusal(type(day(-1), [scale(250, { deducts: true })], { actor: "owner" }))).toBe("SCALE_TOTAL_IN_USE");
    // A scale that was not used that evening changes nothing.
    await type(day(-1), [{ scale_no: 1, unused: true }], { actor: "owner" });
    expect(await money(...THREE)).toEqual([100, 0, 300]);
  });

  it("not cleared, and the later one took nothing off: only a person knows whether that paper holds it, and the tablet asks the same", async () => {
    await around(true);
    const scales = [scale(250, { was_reset: false })];
    const question = { question: "later_total", data: { scale_no: 1, day: day(-1), total: 250, later_day: DAY, later_total: 400 } };
    const answers = { includes_previous: "only_today" } as const;
    expect(await refusal(type(day(-1), scales, { answers }))).toEqual(question);
    expect(scaleQuestion({ day_from: day(-1), scales, answers }, day(-1), await info())).toEqual(question);
    const added = await type(day(-1), scales, { answers: { ...answers, later_total: "includes_this" } });
    expect(await money(...THREE)).toEqual([100, 250, 150]);
    // Taken back: the later paper's money is all there again.
    await value(db, "public.void_scale_booking($1::uuid)", [added.event_id]);
    expect(await money(...THREE)).toEqual([100, null, 400]);
    await type(day(-1), scales, { answers: { ...answers, later_total: "only_its_own" } });
    expect(await money(...THREE)).toEqual([100, 250, 400]);
  });

  it("asks nothing where the later paper has less: it was cleared in between", async () => {
    await around(true);
    await type(day(-1), [scale(450, { was_reset: false })], { answers: { includes_previous: "only_today" } });
    expect(await money(...THREE)).toEqual([100, 450, 400]);
  });

  it("a total said to be cleared that the next evening found in its paper can still be put right", async () => {
    const first = await type(day(-1), [scale(100)], { at: await at(day(-1), "21:30") });
    await type(DAY, [scale(250, { deducts: true })]); // "Sí, hoy y ayer"
    await type(day(-1), [scale(110)], { actor: "owner", replaces: first.event_id });
    expect(await money(day(-1), DAY)).toEqual([110, 140]);
  });
});

it("adds up to the paper in whatever order the evenings are typed, corrected and taken back", async () => {
  // Deterministic: a failure names its history.
  let state = 0;
  const roll = (n: number) => (state = (state * 48_271) % 2_147_483_647) % n;
  for (let history = 1; history <= 30; history += 1) {
    state = history * 7_919;
    await db.exec("delete from public.scale_reports; delete from public.scale_bookings; delete from public.till_events");
    // A scale adds up until somebody clears it after closing. Evening 0 is the oldest.
    const evenings: { day: string; cleared: boolean; paper: number }[] = [];
    for (let i = 0; i < 7; i += 1) {
      const last = evenings.at(-1);
      evenings.push({ day: day(i - 6), cleared: roll(2) === 0, paper: 1 + roll(50_000) + (last && !last.cleared ? last.paper : 0) });
    }
    /** Is the money of evening `i` still in the paper of evening `j`? */
    const holds = (i: number, j: number) => evenings.slice(i, j).every((e) => !e.cleared);
    const typed = new Map<number, string>();
    const told: string[] = [];
    for (let step = 0; step < 14; step += 1) {
      const i = roll(7);
      const id = typed.get(i);
      const [before, after] = [[...typed.keys()].filter((k) => k < i).sort((a, b) => b - a)[0], [...typed.keys()].filter((k) => k > i).sort((a, b) => a - b)[0]];
      if (id !== undefined && roll(2) === 0) {
        await value(db, "public.void_scale_booking($1::uuid)", [id]);
        typed.delete(i);
        told.push(`${i} taken back`);
      } else {
        const { day: d, cleared, paper } = evenings[i];
        const { event_id } = await type(d, [scale(paper / 100, { was_reset: cleared, ...(before === undefined ? {} : { deducts: holds(before, i) }) })], {
          actor: "owner",
          ...(id === undefined ? {} : { replaces: id }),
          answers: {
            skipped_day: "only_today", includes_previous: "only_today", much_higher: "yes", much_lower: "yes", repeat: "yes_today",
            later_total: after !== undefined && holds(i, after) ? "includes_this" : "only_its_own",
          },
        });
        typed.set(i, event_id);
        told.push(`${i} typed`);
      }
      const order = [...typed.keys()].sort((a, b) => a - b);
      const expected = order.map((k, n) => [evenings[k].day, evenings[k].paper - (n > 0 && holds(order[n - 1], k) ? evenings[order[n - 1]].paper : 0)]);
      const actual = await rows<{ day: string; cents: number }>(db, "select b.day_to::text as day, (private.booking_takings(b.id) * 100)::int as cents from public.scale_bookings b where b.replaced_at is null order by 1");
      expect(actual.map((r) => [r.day, r.cents]), `history ${history}: ${told.join(", ")}; cleared after ${evenings.flatMap((e, k) => (e.cleared ? [k] : [])).join(" ")}`).toEqual(expected);
    }
  }
});

describe("the day a deduction was meant for (deducts_day)", () => {
  const money = async () => (await shopDay(DAY)).revenue;
  const tonight = (deducts_day: string) => type(DAY, [scale(400, { deducts: true, deducts_day })], { answers: { skipped_day: "only_today" } });

  it("a total that has come in since then and was not cleared is taken off: the paper holds it too", async () => {
    await type(day(-2), [scale(100, { was_reset: false })], { at: await at(day(-2), "21:30") });
    await type(day(-1), [scale(250, { was_reset: false, deducts: true })], { at: await at(day(-1), "21:30") });
    await tonight(day(-2));
    expect(await money()).toBe(150);
  });

  it("one that was cleared is asked about again, by the tablet too; one that is not there is refused", async () => {
    await type(day(-2), [scale(100, { was_reset: false })], { at: await at(day(-2), "21:30") });
    await type(day(-1), [scale(250, { deducts: true })], { at: await at(day(-1), "21:30") });
    const question = { question: "not_reset", data: { scale_no: 1, day: day(-1), previous_total: 250, printed_total: 400, today: 150 } };
    expect(await refusal(tonight(day(-2)))).toEqual(question);
    expect(scaleQuestion({ day_from: DAY, scales: [scale(400, { deducts: true, deducts_day: day(-2) })] }, DAY, await info())).toEqual(question);
    expect(await refusal(tonight(DAY))).toBe("SCALE_TOTAL_NOT_FOUND");
    await tonight(day(-1));
    expect(await money()).toBe(150);
  });
});

describe("taking a total back", () => {
  const voided = (id: string) => value(db, "public.void_scale_booking($1::uuid)", [id]);

  it("leaves that evening without one, keeps the row, and works the later evenings out again", async () => {
    await type(day(-2), [scale(100, { was_reset: false })], { at: await at(day(-2), "21:30") });
    const wrong = await type(day(-1), [scale(250, { deducts: true, was_reset: false })], { at: await at(day(-1), "21:30") });
    await type(DAY, [scale(400, { deducts: true })]);
    expect(await voided(wrong.event_id)).toEqual({ booking_id: wrong.event_id, already_voided: false });
    expect(await voided(wrong.event_id)).toEqual({ booking_id: wrong.event_id, already_voided: true });
    expect(await shopDay(day(-1))).toMatchObject({ state: "missing", revenue: null });
    expect(await shopDay(DAY)).toMatchObject({ revenue: 300 });
    expect(await rows(db, "select voided_at is not null as voided, replaced_by from public.scale_bookings where id = $1", [wrong.event_id])).toEqual([{ voided: true, replaced_by: null }]);
    // Typed again, everything follows.
    await type(day(-1), [scale(240, { deducts: true, was_reset: false })], { actor: "owner" });
    expect((await Promise.all([day(-2), day(-1), DAY].map(shopDay))).map((d) => d.revenue)).toEqual([100, 140, 160]);
  });

  it("knows only totals that stand", async () => {
    const first = await type(DAY, [scale(592.4)]);
    await type(DAY, [scale(595.6)], { replaces: first.event_id });
    for (const id of [first.event_id, crypto.randomUUID()]) expect(await refusal(voided(id))).toBe("SCALE_TOTAL_NOT_FOUND");
  });
});

it("a scale left out of a correction is a question too, also when there is no earlier closing", async () => {
  const both = await type(DAY, [scale(400), scale(192.4, { scale_no: 2 })]);
  const question = { question: "scale_missing", data: { scale_no: 2 } };
  expect(await refusal(type(DAY, [scale(410)], { replaces: both.event_id }))).toEqual(question);
  expect(scaleQuestion({ day_from: DAY, scales: [scale(410)], replaces: both.event_id }, DAY, await info())).toEqual(question);
  await type(DAY, [scale(410)], { replaces: both.event_id, answers: { scale_missing: "gone" } });
  expect((await shopDay(DAY)).revenue).toBe(410);
});

it("a total on a day marked «no abrió» takes the mark away: the shop opened", async () => {
  await value(db, "public.mark_shop_not_opened(3::smallint, $1::date, true)", [DAY]);
  await type(DAY, [scale(300)]);
  expect(await rows(db, "select day from public.shop_closed_days where shop_id = 3")).toEqual([]);
  expect(await value(db, "private.previous_business_day(3::smallint, $1::date)::text", [day(1)])).toBe(DAY);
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
