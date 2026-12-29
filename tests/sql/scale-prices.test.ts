import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ClosingInfoSchema, ScalePriceStatusSchema, type ChangedPrice } from "@/lib/closing/types";
import { FEATURES } from "@/lib/features/registry";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, refusal, rows, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/** "Precios nuevos" (DB42 to DB44): what a shop still has to key into its own scales. */

let db: PGlite;
let n = 0;
beforeAll(async () => {
  db = await createTestDb({ clock: true });
});
afterAll(() => db.close());

/** Tuesday 1 December 2026, and the days after it. */
const TUE = "2026-12-01";
const WED = "2026-12-02";
const at = (day: string, time: string) => madridInstant(db, day, time);
const clock = async (day: string, time: string) => setNow(db, await at(day, time));

beforeEach(async () => {
  await db.exec("delete from public.scale_prices_set; delete from public.till_events; delete from public.shop_closings; delete from public.scale_codes; delete from public.feature_settings where not baseline; delete from public.feature_setting_changes; delete from public.product_prices; update public.products set is_active = false");
  await clock("2026-11-20", "08:00");
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, "2026-10-05");
  await setTills(db, [1, 2]);
});

const product = (price: number, name = `P${(n += 1)}`) => createProduct(db, { name, pricePerKg: price });
const cola = async (name = `Cola ${(n += 1)}`, offer: [number, number] | null = null) =>
  (await rows<{ id: string }>(db, "insert into public.products (name, category_bracket, sold_by, units_per_case, unit_price, offer_units, offer_price, current_retail_price_per_kg, is_active) values ($1, 'Envasados', 'unit', 12, 2.35, $2, $3, 0, true) returning id", [name, offer?.[0] ?? null, offer?.[1] ?? null]))[0].id;
const price = (id: string, kg: number) => value(db, "public.set_product_price($1, $2::jsonb)", [id, JSON.stringify({ price_per_kg: kg })]);
const confirm = (day: string, prices: object[], o: { at?: string; shop?: number; actor?: "owner" } = {}) => submitEntry(db, "prices_set", o.shop ?? 3, day, { prices }, o);
const list = async (shop = 3) => ClosingInfoSchema.shape.prices.unwrap().unwrap().parse((await value<{ closing: { prices: unknown } }>(db, "public.till_snapshot($1::smallint)", [shop])).closing.prices);
const status = async () => ScalePriceStatusSchema.parse(await value(db, "public.scale_price_status()"));
const brief = (p: ChangedPrice) => [p.old_price_per_kg, p.price_per_kg];
const switchAll = async (key: string, enabled: boolean) => {
  const { revision } = await value<{ revision: number }>(db, "public.feature_settings_snapshot()");
  await value(db, "public.set_feature_settings($1::jsonb, $2, 'owner')", [JSON.stringify([{ key, shop_id: null, enabled }]), revision]);
};

describe("a price stays until it is confirmed (DB42)", () => {
  it("changed and back again: it stays, and goes with the next confirmation", async () => {
    const orange = await product(1.65);
    await clock(TUE, "09:00");
    await confirm(TUE, [{ product_id: orange, price_per_kg: 1.65 }]);
    expect(await list()).toEqual([]);
    await clock(TUE, "10:00");
    await price(orange, 1.45);
    expect((await list()).map(brief)).toEqual([[1.65, 1.45]]);
    await clock(TUE, "11:00");
    await price(orange, 1.65);
    const [row] = await list();
    expect([brief(row), new Date(row.since).getTime(), new Date(row.changed_at!).getTime()]).toEqual([[1.65, 1.65], Date.parse(await at(TUE, "10:00")), Date.parse(await at(TUE, "11:00"))]);
    await clock(TUE, "11:30");
    expect((await confirm(TUE, [{ product_id: orange, price_per_kg: 1.65 }])).result).toEqual({ pending: 0 });
    expect(await list()).toEqual([]);
  });

  it("published five minutes before the confirmation of the old one: one row, since then", async () => {
    const tomato = await product(2.15);
    await clock(TUE, "09:15");
    await price(tomato, 2.25);
    await clock(TUE, "09:20");
    await confirm(TUE, [{ product_id: tomato, price_per_kg: 2.15 }]);
    const [row, ...others] = await list();
    expect([others.length, brief(row), new Date(row.since).getTime()]).toEqual([0, [2.15, 2.25], Date.parse(await at(TUE, "09:15"))]);
  });

  it("the last word is the one said last, not the one that arrived last; a day's delay changes nothing", async () => {
    const tomato = await product(2);
    await clock("2026-11-30", "09:00");
    await price(tomato, 2.1);
    await clock(TUE, "09:00");
    await price(tomato, 2.2);
    await clock(TUE, "10:00");
    await confirm(TUE, [{ product_id: tomato, price_per_kg: 2.2 }]);
    // Said the evening before without a network.
    await confirm("2026-11-30", [{ product_id: tomato, price_per_kg: 2.1 }], { at: await at("2026-11-30", "20:00") });
    expect(await list()).toEqual([]);
  });

  it("in the order of the scale: 9, 15, 102, then those without a code by name", async () => {
    const ids = new Map<string, string>();
    for (const [name, code] of [["A", "102"], ["B", "15"], ["Zeta", null], ["C", "9"], ["Alfa", null]] as const) {
      await clock(WED, "08:00");
      const id = await product(1, `${name} ${(n += 1)}`);
      ids.set(id, name);
      if (code) await db.query("insert into public.scale_codes (shop_id, code, product_id) values (3, $1, $2)", [code, id]);
    }
    await clock(WED, "09:00");
    expect((await list()).map((p) => [p.code, ids.get(p.product_id)])).toEqual([["9", "C"], ["15", "B"], ["102", "A"], [null, "Alfa"], [null, "Zeta"]]);
  });

  it("offers off: an offer counts as none, and is one again when they are on; envasados not until their switch is on", async () => {
    expect([FEATURES.offers.defaultOn, FEATURES.packaged_goods.pending]).toEqual([true, true]);
    const drink = await cola(undefined, [2, 4]);
    await clock(TUE, "09:00");
    expect(await list()).toEqual([]);
    await switchAll("packaged_goods", true);
    await confirm(TUE, [{ product_id: drink, unit_price: 2.35, offer_units: 2, offer_price: 4 }]);
    expect(await list()).toEqual([]);
    await clock(TUE, "12:00");
    await switchAll("offers", false);
    const [row] = await list();
    expect(row).toMatchObject({ unit_price: 2.35, offer_units: null, offer_price: null, old_offer_units: 2, old_offer_price: 4 });
    expect(new Date(row.since).getTime()).toBe(Date.parse(await at(TUE, "12:00")));
    await clock(TUE, "13:00");
    await confirm(TUE, [{ product_id: drink, unit_price: 2.35 }]);
    expect(await list()).toEqual([]);
    await clock(TUE, "14:00");
    await switchAll("offers", true);
    expect(await list()).toMatchObject([{ offer_units: 2, old_offer_units: null }]);
  });

  it("each shop has its own list, and a product off sale is on none", async () => {
    const tomato = await product(2);
    await clock(TUE, "09:00");
    await price(tomato, 3);
    await confirm(TUE, [{ product_id: tomato, price_per_kg: 3 }]);
    expect([(await list(3)).length, (await list(1)).length]).toEqual([0, 1]);
    await clock(TUE, "10:00");
    await price(tomato, 4);
    await db.query("update public.products set is_active = false where id = $1", [tomato]);
    expect(await list(3)).toEqual([]);
  });
});

describe("a shop that never confirmed (DB43)", () => {
  it("5 products of 6 days ago, 2 changed today: 2 rows and 3 unchecked; after the two, 0 and 3", async () => {
    await clock("2026-11-25", "08:00");
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push(await product(1 + i));
    await clock(TUE, "08:00");
    await price(ids[0], 9);
    await price(ids[1], 8);
    const [before] = await status();
    expect([before.shop_id, before.confirmed_at, before.prices.length, before.unchecked]).toEqual([3, null, 2, 3]);
    await clock(TUE, "09:05");
    await confirm(TUE, before.prices.map((p) => ({ product_id: p.product_id, price_per_kg: p.price_per_kg })));
    const [after] = await status();
    expect([new Date(after.confirmed_at!).getTime(), after.prices, after.unchecked]).toEqual([Date.parse(await at(TUE, "09:05")), [], 3]);
    // One nobody compared changes: then it is news. So is a product that is new, weeks later.
    await clock("2026-12-20", "09:00");
    await price(ids[4], 7);
    await product(5);
    const [later] = await status();
    expect([later.prices.map(brief), later.unchecked]).toEqual([[[null, 7], [null, 5]], 2]);
  });

  it("the poll says when it was last confirmed and never how many were not compared; without a shop it is as released", async () => {
    await product(2);
    await clock(TUE, "09:00");
    const { closing } = await value<{ closing: Record<string, unknown> }>(db, "public.till_snapshot(3::smallint)");
    expect([closing.prices, closing.prices_confirmed_at, "unchecked" in closing]).toEqual([[], null, false]);
    expect(ClosingInfoSchema.parse(await value(db, "public.closing_info(3::smallint, $1)", [TUE])).prices).toEqual([]);
    expect(Object.keys(await value<object>(db, "public.till_snapshot()")).sort()).toEqual(["features", "max_ledger_id", "rows"]);
  });
});

describe("the owner's side and what is refused (DB44)", () => {
  it("overdue once the shop has opened a day with it, not if it was shut that day", async () => {
    const tomato = await product(2);
    await clock("2026-11-30", "09:00");
    await confirm("2026-11-30", [{ product_id: tomato, price_per_kg: 2 }]);
    await clock(TUE, "07:40");
    await price(tomato, 3);
    expect((await status()).map((s) => [s.shop_id, s.overdue])).toEqual([[3, false]]);
    await clock(WED, "08:00");
    expect((await status()).map((s) => [s.shop_id, s.overdue])).toEqual([[3, true]]);
    await setOpeningDays(db, 3, [0, 1, 3, 4, 5, 6], "2026-10-05");
    expect((await status())[0].overdue).toBe(false);
  });

  it("only shops whose till is off", async () => {
    await setTills(db, [1, 2, 3]);
    expect(await status()).toEqual([]);
  });

  it("a product twice, half an offer, a price of the other kind, an unknown product; a retry is one", async () => {
    const tomato = await product(2);
    await clock(TUE, "09:00");
    const raw = (prices: object[]) =>
      refusal(at(TUE, "09:00").then((now) => value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id: crypto.randomUUID(), kind: "prices_set", shop_id: 3, day: TUE, occurred_at: now, actor: "staff", payload: { prices } })])));
    const ok = { product_id: tomato, price_per_kg: 2 };
    expect(await raw([ok, ok])).toBe("INVALID_PAYLOAD");
    expect(await raw([{ product_id: tomato, unit_price: 2 }])).toBe("INVALID_PAYLOAD");
    expect(await raw([{ product_id: await cola(), unit_price: 2, offer_units: 2 }])).toBe("INVALID_PAYLOAD");
    expect(await raw([{ ...ok, offer_units: 2, offer_price: 3 }])).toBe("INVALID_PAYLOAD");
    expect(await raw([{ ...ok, product_id: crypto.randomUUID() }])).toBe("UNKNOWN_PRODUCT");
    const id = crypto.randomUUID();
    await submitEntry(db, "prices_set", 3, TUE, { prices: [ok] }, { id });
    expect((await submitEntry(db, "prices_set", 3, TUE, { prices: [ok] }, { id })).duplicate).toBe(true);
    expect(await rows(db, "select count(*)::int as n from public.scale_prices_set")).toEqual([{ n: 1 }]);
  });
});
