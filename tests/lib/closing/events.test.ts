import { describe, expect, it } from "vitest";
import { classifyEventAnswer, dependsOn, eventFeature, TillEventRequestSchema, TillEventSchema, type TillEvent } from "@/lib/closing/events";
import { clockOffsetMs, correctedTime } from "@/lib/closing/clock";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const event = (kind: string, payload: object) => ({ event_id: ID, shop_id: 3, day: "2026-12-28", occurred_at: "2026-12-28T21:40:00+01:00", kind, payload });
const accepts = (kind: string, payload: object) => TillEventSchema.safeParse(event(kind, payload)).success;

describe("what a tablet may queue", () => {
  it("never lets a missing figure through as if it had been answered", () => {
    const drawer = { opening_float: 100, card_total: 310.15, bizum_total: null, float_left: 100, counted: 290.85, counted_at: "2026-12-28T21:38:00+01:00" };
    expect(accepts("cash_count", drawer)).toBe(true); // null = "No lo sé"
    for (const key of ["opening_float", "card_total", "bizum_total", "float_left", "counted", "counted_at"]) expect(accepts("cash_count", { ...drawer, [key]: undefined }), key).toBe(false);
    expect(accepts("cash_count", { ...drawer, counted: null })).toBe(false);
    expect(accepts("cash_count", { ...drawer, card_total: -1 })).toBe(false);
    expect(accepts("cash_count", { ...drawer, card_total: 1.234 })).toBe(false);
  });

  it("takes a scale with its total and its answer, or one that was not used, never a blank one", () => {
    const day_from = "2026-12-28";
    expect(accepts("scale_sales", { day_from, scales: [{ scale_no: 1, printed_total: 0, was_reset: true }, { scale_no: 2, unused: true }] })).toBe(true);
    expect(accepts("scale_sales", { day_from, scales: [{ scale_no: 1 }] })).toBe(false);
    expect(accepts("scale_sales", { day_from, scales: [{ scale_no: 1, printed_total: 592.4 }] })).toBe(false);
    expect(accepts("scale_sales", { day_from, scales: [{ scale_no: 1, unused: false }] })).toBe(false);
  });

  it("wants grams or units, one of the two; a count of 0 is an answer", () => {
    expect(accepts("waste", { product_id: ID, grams: 350, entry: "typed" })).toBe(true);
    expect(accepts("waste", { product_id: ID, grams: 350, units: 1, entry: "typed" })).toBe(false);
    expect(accepts("waste", { product_id: ID, entry: "typed" })).toBe(false);
    const item = { id: ID, product_id: ID, counted_at: "2026-12-28T20:45:00+01:00" };
    expect(accepts("counts", { context: "closing", items: [{ ...item, grams: 0 }] })).toBe(true);
    expect(accepts("counts", { context: "closing", items: [item] })).toBe(false);
  });

  it("takes only the agreed reasons for money in and out", () => {
    expect(accepts("cash_movement", { direction: "out", reason: "supplier", amount: 60 })).toBe(true);
    expect(accepts("cash_movement", { direction: "in", reason: "supplier", amount: 60 })).toBe(false);
    expect(accepts("cash_movement", { direction: "out", reason: "supplier", amount: 0 })).toBe(false);
    expect(accepts("cash_movement", { direction: "out", reason: "owed", amount: 12 })).toBe(false); // no credit
    expect(accepts("cash_movement", { cancels: OTHER })).toBe(true);
  });

  it("belongs to a switch; a count in the middle of the day to the packaged goods", () => {
    const items = [{ id: ID, product_id: ID, counted_at: "2026-12-28T20:45:00+01:00", grams: 0 }];
    const of = (kind: string, payload: object) => eventFeature(TillEventSchema.parse(event(kind, payload)));
    expect([
      of("waste", { product_id: ID, grams: 350, entry: "scale" }),
      of("counts", { context: "closing", items }),
      of("counts", { context: "anytime", items }),
      of("scale_sales", { day_from: "2026-12-28", scales: [{ scale_no: 1, unused: true }] }),
      of("cash_movement", { cancels: OTHER }),
      of("prices_set", { prices: [{ product_id: ID, price_per_kg: 1.99 }] }),
      of("day_finish", {}),
    ]).toEqual(["waste", "shelf_count", "packaged_goods", "scale_sales", "cash_count", "scale_price_list", "close_shop"]);
  });

  it("adds the moment and the unsent sales only when sending", () => {
    const stored = event("day_finish", {});
    expect(TillEventSchema.safeParse(stored).success).toBe(true);
    expect(TillEventRequestSchema.safeParse(stored).success).toBe(false);
    const sent = TillEventRequestSchema.parse({ ...stored, sent_at: "2026-12-28T21:41:00+01:00", unsent_sales: 2, actor: "owner" });
    expect(sent).not.toHaveProperty("actor"); // who it is comes from the session
  });
});

describe("what to do with an answer", () => {
  it.each([
    [200, null, "done"],
    [201, null, "done"],
    [401, "UNAUTHENTICATED", "auth"],
    [409, "ANSWER_NEEDED", "question"],
    [409, "EVENT_ID_CONFLICT", "refused"],
    [403, "FEATURE_OFF", "refused"],
    [422, "ENTRY_DAY_NOT_ALLOWED", "refused"],
    [408, null, "retry"],
    [429, null, "retry"],
    [500, null, "retry"],
    [503, "UNKNOWN_EVENT", "retry"],
  ] as const)("%s %s is %s", (status, code, outcome) => {
    expect(classifyEventAnswer(status, code)).toBe(outcome);
  });

  it("knows which entry another one waits for", () => {
    const of = (kind: string, payload: object) => dependsOn(TillEventSchema.parse(event(kind, payload)) as TillEvent);
    expect(of("cash_movement", { cancels: OTHER })).toBe(OTHER);
    expect(of("cash_movement", { direction: "in", reason: "other", amount: 5 })).toBeNull();
    expect(of("scale_sales", { day_from: "2026-12-28", replaces: OTHER, scales: [{ scale_no: 1, unused: true }] })).toBe(OTHER);
    expect(of("day_finish", {})).toBeNull();
  });
});

describe("a tablet whose clock is wrong", () => {
  const now = new Date("2026-12-28T20:00:00Z");
  it("is put right from 2 minutes on, in both directions, and left alone below", () => {
    expect(correctedTime("2026-12-28T16:50:00Z", "2026-12-28T17:00:00Z", now)).toBe("2026-12-28T19:50:00.000Z");
    expect(correctedTime("2026-12-29T21:50:00Z", "2026-12-29T22:00:00Z", now)).toBe("2026-12-28T19:50:00.000Z");
    expect(correctedTime("2026-12-28T19:50:00Z", "2026-12-28T19:58:30Z", now)).toBe("2026-12-28T19:50:00Z");
    expect(correctedTime("2026-12-28T19:50:00Z", undefined, now)).toBe("2026-12-28T19:50:00Z");
    expect(clockOffsetMs("nonsense", now)).toBe(0);
  });
});

it("no entry carries more than its figures: `shown` is eight of them, and a time is no longer than a time", () => {
  const event = (payload: object, more: object = {}) => ({ event_id: "44444444-4444-4444-8444-444444444444", shop_id: 1, day: "2026-12-28", occurred_at: "2026-12-28T20:00:00Z", sent_at: "2026-12-28T20:00:00Z", unsent_sales: 0, kind: "cash_count", payload: { opening_float: 1, card_total: 1, bizum_total: 1, float_left: 1, counted: 1, counted_at: "2026-12-28T20:00:00Z", ...payload }, ...more });
  const shown = { status: "ok", missing: [], takings: 1, cash_in: 0, cash_out: 0, expected: 1, difference: 0, without_bizum: null };
  const size = (e: object) => JSON.stringify(TillEventRequestSchema.parse(e)).length;
  expect(size(event({ shown }))).toBeLessThan(700);
  const big = "a".repeat(3_000_000);
  expect(TillEventRequestSchema.safeParse(event({ shown: { x: big } })).success).toBe(false);
  // What it does not know it drops.
  expect(size(event({ shown: { ...shown, x: big }, y: big }, { z: big }))).toBeLessThan(700);
  expect(TillEventRequestSchema.safeParse(event({ shown: { ...shown, missing: Array(10_000).fill("card") } })).success).toBe(false);
  const long = `2026-12-28T20:00:00.${"0".repeat(3_000_000)}Z`;
  for (const bad of [event({ counted_at: long }), event({ card_at: long }), event({}, { occurred_at: long }), event({}, { sent_at: long }), event({}, { waiting: { as_of: long, days: [] } })]) expect(TillEventRequestSchema.safeParse(bad).success).toBe(false);
});
