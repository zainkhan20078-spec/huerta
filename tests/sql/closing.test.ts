import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ClosingInfoSchema, ClosingOverviewSchema } from "@/lib/closing/types";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, recordSale, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/** Migration 20261230700000: "Cerrar tienda". Shops 1 and 2 sell at the till, Shop 3 on its scale. Monday 28 December. */
const DAY = "2026-12-28";
const day = (n: number) => addDays(DAY, n);
let db: PGlite;
let banana: string;
const at = (d: string, time: string) => madridInstant(db, d, time);
const clock = async (time: string, d = DAY) => setNow(db, await at(d, time));

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await setNow(db, await at(day(-20), "08:00"));
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, day(-60));
  banana = await createProduct(db, { name: "Plátano", crateWeightGrams: 18_000 });
  await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) select s, $1, 90000, 'unloading', gen_random_uuid() from generate_series(1, 3) s", [banana]);
});
afterAll(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

const poll = (shop: number | null) => value<Record<string, unknown>>(db, "public.till_snapshot($1::smallint)", [shop]);
const tablet = async (shop: number) => ClosingInfoSchema.parse((await poll(shop)).closing);
const owner = async (shop: number, d = DAY) => ClosingInfoSchema.parse(await value(db, "public.closing_info($1::smallint, $2::date)", [shop, d]));
const overview = async (d = DAY) => ClosingOverviewSchema.parse(await value(db, "public.closing_overview($1::date)", [d]));
const finish = async (shop: number, time: string, o: { day?: string; on?: string } = {}) => {
  await clock(time, o.on ?? DAY);
  return (await submitEntry(db, "day_finish", shop, o.day ?? DAY, {})).result;
};

it("the till's poll: as always without a shop; with one, its closing and the server's time", async () => {
  await clock("20:00");
  expect(Object.keys(await poll(null)).sort()).toEqual(["features", "max_ledger_id", "rows"]);
  const answer = await poll(3);
  expect(Object.keys(answer).sort()).toEqual(["closing", "features", "max_ledger_id", "rows", "server_time"]);
  expect(JSON.stringify(answer.closing)).not.toMatch(/cost|margin|doubtful|asked|late/);
  // A closing that cannot be read never stops the stock.
  await db.exec("alter table public.cash_counts rename to elsewhere");
  expect(await poll(3)).toMatchObject({ closing: null, rows: expect.any(Array) });
});

describe("what an evening holds", () => {
  it("waste: when, how it was entered, and what was taken back; whether it looked odd only for the owner", async () => {
    await clock("13:56");
    const { event_id } = await submitEntry(db, "waste", 1, DAY, { product_id: banana, grams: 3_000, entry: "typed" });
    // Nobody has recorded a sale here for days, so more than two crates is odd.
    await submitEntry(db, "waste", 1, DAY, { product_id: banana, grams: 36_001, entry: "scale", answers: { over_stock: "yes" } });
    await clock("22:10");
    await db.query("select public.void_spoilage($1)", [event_id]);
    const [first, second] = (await owner(1)).days[1].waste;
    expect([first.grams, first.entry, new Date(first.at).toISOString(), first.voided_at !== null, first.doubtful, first.asked, first.late]).toEqual([3_000, "typed", new Date(await at(DAY, "13:56")).toISOString(), true, false, false, false]);
    expect([second.grams, second.voided_at, second.doubtful, second.asked]).toEqual([36_001, null, true, true]);
    expect((await tablet(1)).days[1].waste[0]).not.toHaveProperty("doubtful");
    // Rows from before the queue, or loaded without the trigger, still have their hour.
    await db.exec("set local session_replication_role = replica");
    await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at) values (1, $1, -500, 'spoilage', gen_random_uuid(), $2)", [banana, await at(DAY, "10:00")]);
    await db.exec("set local session_replication_role = origin");
    expect((await tablet(1)).days[1].waste.at(-1)).toMatchObject({ grams: 500, entry: null, voided_at: null });
  });

  it("counts: the last answer for each product, and how many of the list are left", async () => {
    await clock("20:44");
    const list = [banana, ...(await Promise.all(Array.from({ length: 7 }, (_, i) => createProduct(db, { name: `Fruta ${i}` }))))];
    const count = async (product_id: string, grams: number, quarters: number) =>
      submitEntry(db, "counts", 1, DAY, { context: "closing", list, items: [{ id: crypto.randomUUID(), product_id, counted_at: new Date(await value<string>(db, "now()::text")).toISOString(), grams, quarters }] });
    await count(banana, 0, 0);
    await clock("20:47");
    await count(banana, 9_000, 2);
    for (const id of list.slice(1, 5)) await count(id, 1_000, 1);
    const evening = (await tablet(1)).days[1];
    expect(evening.counted.find((c) => c.product_id === banana)).toMatchObject({ grams: 9_000, units: null, quarters: 2, counted_at: expect.stringContaining("19:47") });
    expect([evening.counted.length, evening.to_count, evening.count_list]).toEqual([5, 8, list]);
    expect((await tablet(1)).counted_before).toHaveLength(5);
    // Yesterday nobody began: that list is gone. The shop where nothing arrived lately has nothing to count.
    expect((await tablet(1)).days[0].to_count).toBeNull();
    expect((await tablet(2)).days[1].to_count).toBe(0);
  });

  it("what a crate weighs where the last delivery's weigh something else, and what waits without a price", async () => {
    await clock("12:00");
    const lettuce = await createProduct(db, { name: "Lechuga", crateWeightGrams: 6_000 });
    await db.query(`with i as (insert into public.invoices (source) values ('manual') returning id),
      l as (insert into public.invoice_lines (invoice_id, product_id, crates_bought, total_weight_grams, cost_per_kg, final_retail_price_per_kg) select id, $1, 4, 48000, 1, 2 from i returning id)
      insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates) select l.id, s, 2 from l, generate_series(1, 2) s`, [lettuce]);
    expect(await tablet(1)).toMatchObject({ crate_grams: [{ product_id: lettuce, grams: 12_000 }], waiting: [{ product_id: lettuce, quantity: 24_000 }] });
    expect((await tablet(3)).crate_grams).toEqual([]);
  });
});

describe("when a shop has closed", () => {
  it("the latest time of that evening stands; a Bizum added the next day does not move it", async () => {
    expect(await finish(3, "21:40")).toEqual({ first: true });
    expect(await finish(3, "21:55")).toEqual({ first: false });
    await finish(3, "09:00", { on: "2026-12-29" });
    const finished = async (d = DAY) => new Date((await overview(d)).shops[2].finished_at!).toISOString();
    expect(await finished()).toBe(new Date(await at(DAY, "21:55")).toISOString());
    // One made that evening replaces one of a later day, however late it arrives; of two later ones the first stands.
    for (const [on, time, stands] of [["2026-12-29", "10:00", ["2026-12-29", "10:00"]], ["2026-12-29", "09:00", ["2026-12-29", "09:00"]], [DAY, "21:40", [DAY, "21:40"]], ["2026-12-29", "09:30", [DAY, "21:40"]]] as const) {
      await clock("12:00", "2026-12-29");
      await submitEntry(db, "day_finish", 2, DAY, {}, { at: await at(on, time) });
      expect([time, new Date((await overview()).shops[1].finished_at!).toISOString()]).toEqual([time, new Date(await at(...(stands as [string, string]))).toISOString()]);
    }
    // A Saturday finished on Monday for the first time has Monday's hour.
    await clock("08:30");
    await db.query("select public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id: crypto.randomUUID(), kind: "day_finish", shop_id: 3, day: day(-1), occurred_at: await at(DAY, "08:30"), actor: "staff", payload: {} })]);
    expect(await finished(day(-1))).toBe(new Date(await at(DAY, "08:30")).toISOString());
  });
});

it("the owner sees every shop at once, and any of the last thirty days as it was", async () => {
  await clock("20:00");
  const sell = (shop: number, eur: number) => recordSale(db, { shopId: shop, items: [{ product_id: banana, grams_sold: 1000, price_per_kg: eur }] });
  await sell(1, 812.4);
  await sell(2, 745.1);
  await submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 592.4, was_reset: true }] });
  const { shops } = await overview();
  expect(shops.map((s) => [s.shop_id, s.opening, s.till_on, s.state, s.booking?.takings ?? s.tickets.total])).toEqual([
    [1, "open", true, "detail", 812.4],
    [2, "open", true, "detail", 745.1],
    [3, "open", false, "total", 592.4],
  ]);
  await db.query("insert into public.calendar_events (event_date, event_name, shops_closed) values ('2026-12-25', 'Navidad', true)");
  const saturday = await owner(3, "2026-12-26");
  expect([saturday.today, saturday.previous_day, saturday.days.map((d) => d.day), saturday.scale_totals]).toEqual(["2026-12-26", "2026-12-24", ["2026-12-24", "2026-12-26"], []]);
  for (const wrong of ["2026-12-29", "2026-11-27"]) await expect(owner(3, wrong)).rejects.toMatchObject({ message: "INVALID_PAYLOAD" }).finally(() => db.exec("rollback; begin").then(() => clock("20:00")));
});
