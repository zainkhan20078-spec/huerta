import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TillEventAnswerSchema, TillEventRequestSchema } from "@/lib/closing/events";
import { countQuestion } from "@/lib/closing/questions";
import { DayCountsSchema } from "@/lib/closing/types";
import { InventorySnapshotSchema } from "@/lib/pos/schemas";
import { addDays } from "@/lib/time";
import { CASE_SIZE, COUNT_CASES, type CountCase } from "../fixtures/question-cases";
import { createProduct, createTestDb, EVERY_DAY, expectRpcError, madridInstant, refusal, rows, setNow, setOpeningDays, setTills, stockGrams, submitEntry, value } from "./helpers";

/**
 * Migration 20261230200000: shelf counts from a tablet's queue, and what the owner sees of them. Shop 1 sells at
 * the till every day, so its stock is known; Shop 2 too, but nobody recorded a sale yesterday; Shop 3 on its scale.
 * It is 20:45 on Monday 28 December.
 */
const DAY = "2026-12-28";
const day = (n: number) => addDays(DAY, n);
let db: PGlite;
/** Sold a gram a day and never delivered: its record is below zero. */
let filler: string;
const at = (d: string, time: string) => madridInstant(db, d, time);
const clock = async (d: string, time: string) => setNow(db, await at(d, time));

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await clock(day(-10), "08:00");
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, day(-30));
  filler = await createProduct(db, { name: "Relleno" });
  for (let n = -9; n <= 0; n += 1) {
    await clock(day(n), "10:00");
    for (const shop of n === -1 ? [1] : [1, 2]) await db.query("select public.record_sale($1::smallint, 'cash', $2::jsonb)", [shop, JSON.stringify([{ product_id: filler, grams_sold: 1, price_per_kg: 1 }])]);
  }
  await clock(DAY, "20:45");
});
afterAll(() => db.close());

let n = 0;
const product = (crate = CASE_SIZE) => createProduct(db, { name: `Producto ${(n += 1)}`, crateWeightGrams: crate });
const post = async (shop: number, id: string, grams: number, d: string, time: string, type = grams < 0 ? "spoilage" : "unloading") =>
  db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at) values ($1, $2, $3, ($4)::public.movement_type, gen_random_uuid(), $5)", [shop, id, grams, type, await at(d, time)]);

type Item = { product_id: string; grams?: number; units?: number; quarters?: number; answers?: object; counted_at?: string };
async function send(shop: number, items: Item[], o: { day?: string; time?: [string, string]; context?: string; list?: string[] } = {}) {
  const made = await at(...(o.time ?? ([DAY, "20:45"] as const)));
  const event = TillEventRequestSchema.parse({
    event_id: randomUUID(), kind: "counts", shop_id: shop, day: o.day ?? DAY, occurred_at: made, sent_at: new Date(await value<string>(db, "now()::text")).toISOString(), unsent_sales: 0,
    payload: { context: o.context ?? "closing", ...(o.list ? { list: o.list } : {}), items: items.map((i) => ({ id: randomUUID(), counted_at: made, ...i })) },
  });
  const answer = TillEventAnswerSchema.parse(await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ ...event, actor: "staff" })]));
  return { answer, event, ids: event.kind === "counts" ? event.payload.items.map((i) => i.id) : [] };
}
const counts = async (from = DAY, to = from) => DayCountsSchema.parse(await value(db, "public.day_counts($1::date, $2::date)", [from, to]));
const countOf = async (id: string, from?: string, to?: string) => (await counts(from, to)).find((c) => c.count_id === id)!;

describe("a correction of the same evening is judged as if the first answer had not been given", () => {
  it.each([3, 1])("shop %i (3 on its scale, 1 on its tablet): «Nada», then one crate of the two there are", async (shop) => {
    const id = await product();
    await post(shop, id, 20_000, day(-1), "09:00");
    // Two evenings ago it was counted, so this is no first count.
    await send(shop, [{ product_id: id, grams: 20_000 }], { day: day(-1), time: [day(-1), "20:45"] });
    await send(shop, [{ product_id: id, grams: 0 }]);
    const { ids } = await send(shop, [{ product_id: id, grams: 10_000 }], { time: [DAY, "20:46"] });
    expect(await countOf(ids[0])).toMatchObject({ doubtful: false, most: 20_000 });
    // More than there can be is still more than there can be.
    const { ids: over } = await send(shop, [{ product_id: id, grams: shop === 3 ? 22_501 : 45_000 }], { time: [DAY, "20:47"] });
    expect(await countOf(over[0])).toMatchObject({ doubtful: true, most: 20_000 });
  });

  it("the correction of a first count is still an opening balance; an earlier evening's count is in the record", async () => {
    const id = await product();
    await post(3, id, 10_000, day(-1), "09:00");
    await send(3, [{ product_id: id, grams: 0 }]);
    const { ids } = await send(3, [{ product_id: id, grams: 60_000 }], { time: [DAY, "20:46"] });
    expect(await countOf(ids[0])).toMatchObject({ doubtful: false });
    const other = await product();
    await post(3, other, 40_000, day(-2), "09:00");
    await send(3, [{ product_id: other, grams: 10_000 }], { day: day(-1), time: [day(-1), "20:45"] });
    const { ids: next } = await send(3, [{ product_id: other, grams: 20_000 }]);
    expect(await countOf(next[0])).toMatchObject({ doubtful: true, most: 10_000 });
  });
});

describe("a count is stored whatever it says", () => {
  it("eight in one entry, one of them odd and nobody asked: all stored, that one marked, the tablet not told", async () => {
    const ids = await Promise.all(Array.from({ length: 8 }, () => product()));
    for (const id of ids) await post(1, id, 40_000, day(-3), "08:00");
    const { answer, ids: sent } = await send(1, ids.map((id, i) => ({ product_id: id, grams: i === 3 ? 0 : 38_000 })), { list: ids });
    expect(JSON.stringify(answer)).not.toMatch(/doubt/i);
    const seen = await counts();
    expect(sent.map((id) => seen.find((c) => c.count_id === id)!).map((c) => [c.doubtful, c.asked])).toEqual(ids.map((_, i) => [i === 3, false]));
    expect([await stockGrams(db, 1, ids[3]), await stockGrams(db, 1, ids[0])]).toEqual([0, 38_000]);
    expect(await rows(db, "select count_list from public.shop_closings where shop_id = 1 and day = $1", [DAY])).toEqual([{ count_list: ids }]);
    // A second list does not replace the first.
    await send(1, [{ product_id: ids[0], grams: 1_000 }], { list: [ids[0]] });
    expect(await rows(db, "select cardinality(count_list)::int as n from public.shop_closings where shop_id = 1 and day = $1", [DAY])).toEqual([{ n: 8 }]);
  });

  /** A product in the state a case describes. */
  async function stage(c: CountCase) {
    const shop = !c.tillOn ? 3 : c.basis === "current" ? 1 : 2;
    const id = await product();
    if (c.countedBefore) await db.query("select private.post_count(gen_random_uuid(), gen_random_uuid(), $1::smallint, $2, $3, $4, $5, null, null, false)", [shop, id, await at(day(-3), "21:00"), day(-3), c.record]);
    else if (c.record !== 0) await post(shop, id, c.record, day(-4), "08:00");
    if (c.waiting) {
      const [{ line }] = await rows<{ line: string }>(db, `with i as (insert into public.invoices (source) values ('manual') returning id)
        insert into public.invoice_lines (invoice_id, product_id, crates_bought, total_weight_grams, cost_per_kg, final_retail_price_per_kg) select i.id, $1, $2::int, $2::int * $3::int, 1, 1 from i returning id as line`, [id, c.waiting / CASE_SIZE, CASE_SIZE]);
      await db.query("insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates) values ($1, $2, $3)", [line, shop, c.waiting / CASE_SIZE]);
    }
    return { shop, id };
  }

  it("marks exactly what the tablet asks about", async () => {
    for (const c of COUNT_CASES) {
      const { shop, id } = await stage(c);
      const row = InventorySnapshotSchema.parse(await value(db, "public.inventory_snapshot()")).rows.find((r) => r.shop_id === shop && r.product_id === id);
      const asked = countQuestion(c.amount, { ...c, row, caseSize: CASE_SIZE }) !== null;
      const { ids } = await send(shop, [{ product_id: id, grams: c.amount, ...(asked ? { answers: { far_off: "yes" } } : {}) }]);
      const count = await countOf(ids[0]);
      expect([c.name, row?.basis ?? "current", asked, count.doubtful, count.asked, count.first]).toEqual([c.name, c.basis, c.asks, c.asks, c.asks, !c.countedBefore]);
      expect([c.name, count.most]).toEqual([c.name, c.record + (c.waiting ?? 0)]);
    }
  });
});

describe("what the owner sees", () => {
  it("the difference with the record, which changes when a sale arrives late", async () => {
    const banana = await product(18_000);
    await post(1, banana, 11_400, day(-2), "08:00");
    const { ids } = await send(1, [{ product_id: banana, grams: 9_000, quarters: 2 }]);
    expect(await countOf(ids[0])).toMatchObject({ shop_id: 1, day: DAY, grams: 9_000, units: null, quarters: 2, difference: -2_400, most: 11_400, first: true, doubtful: false, late: false, voided_at: null });
    await db.query("select public.record_sale(1::smallint, 'cash', $1::jsonb, gen_random_uuid(), $2)", [JSON.stringify([{ product_id: banana, grams_sold: 400, price_per_kg: 2 }]), await at(DAY, "19:00")]);
    expect(await countOf(ids[0])).toMatchObject({ difference: -2_000, most: 11_000 });
    expect(await stockGrams(db, 1, banana)).toBe(9_000);
  });

  it("no difference where a scale sold and nobody typed what; once it is typed by product, also later, there is one", async () => {
    const orange = await product();
    await post(3, orange, 60_000, day(-5), "08:00");
    await send(3, [{ product_id: orange, grams: 36_000 }], { day: day(-1), time: [day(-1), "20:45"] });
    await db.query("insert into public.shop_closings (shop_id, day, finished_at) values (3, $1, $2) on conflict (shop_id, day) do update set finished_at = excluded.finished_at", [day(-1), await at(day(-1), "21:15")]);
    const { ids } = await send(3, [{ product_id: orange, grams: 20_000 }]);
    expect(await countOf(ids[0])).toMatchObject({ difference: null, first: false });
    // 15,5 kg on the scale's list of products (its screen comes later; the tables are here).
    const booking = randomUUID();
    await db.query("insert into public.scale_bookings (id, shop_id, day_from, day_to, has_products, made_at) values ($1, 3, $2, $2, true, now())", [booking, DAY]);
    const row = randomUUID();
    await db.query(`with r as (insert into public.scale_reports (booking_id, scale_no, printed_total, was_reset, printed_articles, printed_amount) values ($1, 1, 30, true, 1, 30) returning id)
      insert into public.scale_report_rows (id, report_id, line_no, product_id, grams, amount) select $2, r.id, 1, $3, 15500, 30 from r`, [booking, row, orange]);
    await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, happened_at) values (3, $1, -15500, 'sale', $2, private.start_of_business($3::date))", [orange, row, DAY]);
    expect(await countOf(ids[0])).toMatchObject({ difference: -500 });
    expect(await stockGrams(db, 3, orange)).toBe(20_000);
    await db.query("delete from public.scale_report_rows where id = $1", [row]);
    await db.query("delete from public.scale_reports where booking_id = $1", [booking]);
    await db.query("delete from public.scale_bookings where id = $1", [booking]);
  });

  it("a count of eight days ago that arrives now is late, and a newer one stands", async () => {
    const lemon = await product();
    await post(1, lemon, 45_000, day(-9), "08:00");
    await send(1, [{ product_id: lemon, grams: 20_000 }], { day: day(-1), time: [day(-1), "20:45"] });
    const { ids } = await send(1, [{ product_id: lemon, grams: 45_000 }], { day: day(-8), time: [day(-8), "20:40"] });
    expect(await countOf(ids[0], day(-8))).toMatchObject({ late: true, doubtful: false, day: day(-8), difference: 0 });
    expect(await stockGrams(db, 1, lemon)).toBe(20_000);
    expect(await counts(day(-8), day(-2))).not.toEqual([]);
    await expectRpcError(counts(day(-31), DAY), "INVALID_PAYLOAD");
  });

  it("a count id used for a second count is refused, and never answered as if it had been stored", async () => {
    const fig = await product();
    await post(1, fig, 30_000, day(-2), "08:00");
    const id = randomUUID();
    const again = (grams: number) => submitEntry(db, "counts", 1, DAY, { context: "closing", items: [{ id, product_id: fig, counted_at: "2026-12-28T19:44:00Z", grams }] });
    await again(20_000);
    expect(await refusal(again(9_000))).toBe("EVENT_ID_CONFLICT");
    expect(await stockGrams(db, 1, fig)).toBe(20_000);
  });

  it("is not dated before the days its writer may still write for", async () => {
    const plum = await product();
    await post(1, plum, 30_000, day(-25), "08:00");
    const old = (n: number, actor: "staff" | "owner") =>
      at(day(n), "12:00").then((counted_at) => submitEntry(db, "counts", 1, DAY, { context: "anytime", items: [{ id: randomUUID(), product_id: plum, counted_at, grams: 7_000 }] }, { actor }));
    expect(await refusal(old(-20, "staff"))).toBe("ENTRY_DAY_NOT_ALLOWED");
    expect(await stockGrams(db, 1, plum)).toBe(30_000);
    await old(-1, "staff");
    await old(-20, "owner");
    expect(await stockGrams(db, 1, plum)).toBe(7_000);
  });

  it("two answers of one evening are taken back together, once", async () => {
    const pear = await product();
    await post(1, pear, 11_400, day(-2), "08:00");
    const nothing = await send(1, [{ product_id: pear, grams: 0 }], { time: [DAY, "20:44"] });
    const half = await send(1, [{ product_id: pear, grams: 5_000, quarters: 2 }]);
    const ids = [...nothing.ids, ...half.ids];
    const undo = () => value(db, "public.void_stock_counts($1::uuid[])", [ids]);
    expect(await undo()).toEqual({ voided: 2, already_voided: 0 });
    expect(await stockGrams(db, 1, pear)).toBe(11_400);
    expect(await undo()).toEqual({ voided: 0, already_voided: 2 });
    const undone = await countOf(half.ids[0]);
    expect([undone.voided_at !== null, undone.difference]).toEqual([true, -6_400]);
    await expectRpcError(value(db, "public.void_stock_counts($1::uuid[])", [[randomUUID()]]), "COUNT_NOT_FOUND");
    expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
  });
});

describe("«Qué queda»", () => {
  it("asks for at most eight: the same ones for the same data, and nothing counted less than three opening days ago", async () => {
    const list = () => value<string[]>(db, "(select private.count_candidates(2::smallint, $1::date))", [DAY]);
    const deliver = async (id: string, cost: number, d: string) => {
      const [{ line }] = await rows<{ line: string }>(db, `with i as (insert into public.invoices (source, status) values ('manual', 'published') returning id)
        insert into public.invoice_lines (invoice_id, product_id, crates_bought, total_weight_grams, cost_per_kg, final_retail_price_per_kg, status, published_at) select i.id, $1, 2, 20000, $2, 2, 'published', now() from i returning id as line`, [id, cost]);
      await db.query("insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates, created_at) values ($1, 2, 2, $2)", [line, await at(d, "08:00")]);
    };
    const delivered: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const id = await product();
      await deliver(id, 1 + i / 10, day(-3));
      delivered.push(id);
    }
    const first = await list();
    expect(first).toEqual([filler, ...delivered.slice(3).reverse()]); // a record below zero first, then by what they are worth
    expect(await list()).toEqual(first);
    const count = async (id: string, d: string) => db.query("select private.post_count(gen_random_uuid(), gen_random_uuid(), 2::smallint, $1, $2, $3, 1000, null, null, false)", [id, await at(d, "08:30"), d]);
    // Counted two opening days ago: out. Three: in again, for what came since.
    await count(first[2], day(-2));
    expect(await list()).not.toContain(first[2]);
    await count(first[1], day(-3));
    expect(await list()).not.toContain(first[1]);
    await deliver(first[1], 2, day(-1));
    expect(await list()).toContain(first[1]);
  });
});
