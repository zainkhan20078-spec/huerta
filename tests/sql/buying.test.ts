import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BuyingInputsSchema, PurchaseOrderChangesSchema, PurchaseOrderSchema, UsualOrderInputSchema, type BuyingInputs, type PurchaseOrderChanges } from "@/lib/buying";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, expectRpcError, ingest, invoicePayload, madridInstant, publish, recordSale, rows, setNow, setOpeningDays, setTills, submitEntry, unload, value } from "./helpers";

/** The written order (DB45), what "Compra" rests on (DB46) and the usual order (DB47). LMO.md, fixture T: all shops rest on Sundays. */

let db: PGlite;
let n = 0;
beforeAll(async () => {
  db = await createTestDb({ clock: true });
});
afterAll(() => db.close());

const at = (day: string, time: string) => madridInstant(db, day, time);
const clock = async (day: string, time: string) => setNow(db, await at(day, time));
const inputs = async (day: string) => BuyingInputsSchema.parse(await value(db, "public.buying_inputs($1)", [day]));
const save = async (day: string, changes: PurchaseOrderChanges) => PurchaseOrderSchema.parse(await value(db, "public.save_purchase_order($1, $2::jsonb)", [day, JSON.stringify(PurchaseOrderChangesSchema.parse(changes))]));

beforeEach(async () => {
  // Every case has its own products and its own restarts; the days off are those of LMO.md.
  await clock("2026-10-10", "08:00");
  await db.exec("delete from public.purchase_order_lines; delete from public.purchase_orders; delete from public.shop_stock_restarts; delete from public.scale_reports; delete from public.scale_bookings; delete from public.shop_closings; delete from public.till_events");
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, [1, 2, 3, 4, 5, 6], "2026-01-01");
  await setTills(db, [1, 2]);
  await setTills(db, [3], false);
});

const product = (crate = 6000) => createProduct(db, { name: `Tomate ${(n += 1)}`, category: "Hortaliza", crateWeightGrams: crate });
/** Crates left at a shop at the time of the clock, and priced there and then unless `draft`. */
async function deliver(id: string, shop: number, crates: number, grams: number, o: { draft?: boolean; bought?: number; cost?: number } = {}): Promise<string> {
  const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
  const bought = o.bought ?? crates;
  const today = (await rows<{ d: string }>(db, "select private.madrid_day(now())::text as d"))[0].d;
  const { lines } = await ingest(db, invoicePayload({ date: today, lines: [{ name, category: "Hortaliza", crates: bought, grams: (grams / crates) * bought, cost: o.cost ?? 1, price: 2 }] }));
  if (crates > 0) await unload(db, lines[0].invoice_line_id, shop, crates);
  if (!o.draft) await publish(db, [{ invoice_line_id: lines[0].invoice_line_id, final_retail_price_per_kg: 2 }]);
  return lines[0].invoice_line_id;
}
const count = (shop: number, day: string, id: string, grams: number, o: { at?: string; context?: "closing" | "anytime" } = {}) =>
  at(day, "20:45").then((evening) => submitEntry(db, "counts", shop, day, { context: o.context ?? "closing", items: [{ id: crypto.randomUUID(), product_id: id, counted_at: o.at ?? evening, grams }] }, { at: o.at ?? evening }));
const of = (list: BuyingInputs["counts"], id: string) => list.filter((e) => e.product_id === id);
const shopOf = (b: BuyingInputs, shop: number, id: string) => b.shops.find((s) => s.shop_id === shop && s.product_id === id);

describe("the order he writes (DB45)", () => {
  it("a removed line stays removed when an older figure arrives, and gives way to a newer one", async () => {
    const id = await product();
    await clock("2026-12-28", "22:00");
    const line = async (crates: number | null, time: string) => ({ lines: [{ product_id: id, crates, calculated: 4, written_at: await at("2026-12-28", time) }] });
    expect((await save("2026-12-29", await line(4, "21:25"))).lines).toMatchObject([{ product_id: id, crates: 4, calculated: 4 }]);
    expect((await save("2026-12-29", await line(null, "21:30"))).lines).toEqual([]);
    expect((await save("2026-12-29", await line(7, "21:20"))).lines).toEqual([]);
    expect((await save("2026-12-29", await line(7, "21:40"))).lines).toMatchObject([{ crates: 7 }]);
    // Sent again: nothing changes, not even the hour of the order.
    const before = await inputs("2026-12-29");
    await clock("2026-12-28", "23:00");
    await save("2026-12-29", await line(7, "21:20"));
    expect((await inputs("2026-12-29")).order).toEqual(before.order);
  });

  it("a phone whose clock is ahead does not lock its line", async () => {
    const id = await product();
    await clock("2026-12-28", "21:00");
    await save("2026-12-29", { lines: [{ product_id: id, crates: 9, written_at: await at("2026-12-29", "12:00") }] });
    await clock("2026-12-28", "21:01");
    expect((await save("2026-12-29", { lines: [{ product_id: id, crates: 3, written_at: await at("2026-12-28", "21:01") }] })).lines).toMatchObject([{ crates: 3 }]);
  });

  it("no budget and not set are two things; the last one is offered and not applied", async () => {
    await clock("2026-12-28", "21:00");
    const id = await product();
    expect((await inputs("2026-12-29")).order).toEqual({ market_day: "2026-12-29", budget: null, budget_set: false, last_budget: null, last_budget_day: null, updated_at: null, lines: [] });
    expect(await save("2026-12-29", { budget: 600 })).toMatchObject({ budget: 600, budget_set: true });
    const written = await save("2026-12-30", { lines: [{ product_id: id, crates: 1, written_at: await at("2026-12-28", "21:00") }] });
    expect(written).toMatchObject({ budget: null, budget_set: false, last_budget: 600, last_budget_day: "2026-12-29" });
    expect(await save("2026-12-31", { budget: null })).toMatchObject({ budget: null, budget_set: true, last_budget: 600 });
    expect((await inputs("2027-01-02")).order).toMatchObject({ budget: null, budget_set: false, last_budget: null, last_budget_day: null });
    // Said earlier on another device, arriving later.
    expect(await save("2026-12-29", { budget: 500, budget_at: await at("2026-12-28", "20:00") })).toMatchObject({ budget: 600 });
  });

  it("refuses other days, unknown products and a line that does not say what to do", async () => {
    await clock("2026-12-28", "21:00");
    for (const day of ["2026-12-26", "2027-01-12"]) await expectRpcError(save(day, { budget: 1 }), "ENTRY_DAY_NOT_ALLOWED");
    await expectRpcError(save("2026-12-29", { lines: [{ product_id: crypto.randomUUID(), crates: 1, written_at: await at("2026-12-28", "20:00") }] }), "UNKNOWN_PRODUCT");
    const raw = (changes: object) => value(db, "public.save_purchase_order('2026-12-29', $1::jsonb)", [JSON.stringify(changes)]);
    await expectRpcError(raw({ lines: [{ product_id: await product(), written_at: "2026-12-28T20:00:00Z" }] }), "INVALID_PAYLOAD");
    await expectRpcError(raw({ budget: 0 }), "INVALID_PAYLOAD");
    expect(await raw({})).toMatchObject({ updated_at: null });
    expect(await raw({ lines: [] })).toMatchObject({ updated_at: null });
    expect(await rows(db, "select 1 from public.purchase_orders")).toEqual([]);
    for (const time of ["ayer", "now", "infinity", "2026-13-45T10:00:00Z", ""]) {
      await expectRpcError(raw({ lines: [{ product_id: await product(), crates: 1, written_at: time }] }), "INVALID_PAYLOAD");
      if (time !== "") await expectRpcError(raw({ budget: 5, budget_at: time }), "INVALID_PAYLOAD");
    }
  });
});

describe("the usual order by hand (DB47)", () => {
  it("8 on Tuesdays, then null: the average again; his written order does not move", async () => {
    const id = await product();
    for (const [day, crates] of [["2026-12-01", 3], ["2026-12-08", 5], ["2026-12-15", 4]] as const) {
      await clock(day, "08:00");
      await deliver(id, 1, crates, crates * 6000);
    }
    await clock("2026-12-28", "21:00");
    const set = (crates: number | null) => {
      const v = UsualOrderInputSchema.parse({ product_id: id, weekday: 2, crates });
      return value(db, "public.set_usual_order($1, $2::smallint, $3)", [v.product_id, v.weekday, v.crates]);
    };
    await save("2026-12-29", { lines: [{ product_id: id, crates: 6, written_at: await at("2026-12-28", "21:00") }] });
    await set(8);
    const by = await inputs("2026-12-29");
    expect([by.set_by_hand[id], by.usual.filter((u) => u.product_id === id).map((u) => u.crates)]).toEqual([8, [3, 5, 4]]);
    expect((await inputs("2026-12-30")).set_by_hand[id]).toBeUndefined();
    await set(null);
    const again = await inputs("2026-12-29");
    expect([again.set_by_hand[id], again.order.lines[0].crates]).toEqual([undefined, 6]);
    await expectRpcError(value(db, "public.set_usual_order($1, 7::smallint, 1)", [id]), "INVALID_PAYLOAD");
    await expectRpcError(value(db, "public.set_usual_order(gen_random_uuid(), 1::smallint, 1)"), "UNKNOWN_PRODUCT");
  });

  it("a line closed as a typing error counts what was unloaded", async () => {
    const id = await product();
    await clock("2026-12-15", "08:00");
    const line = await deliver(id, 1, 3, 18_000, { bought: 30 });
    await value(db, "public.close_leftover_line($1, 'entry_error')", [line]);
    await clock("2026-12-21", "20:00");
    expect((await inputs("2026-12-22")).usual.filter((u) => u.product_id === id)).toEqual([{ product_id: id, day: "2026-12-15", crates: 3 }]);
    expect((await inputs("2026-12-22")).costs.find((c) => c.product_id === id)).toMatchObject({ crates: 3, cost_per_kg: 1, true_cost: 1.045, day: "2026-12-15" });
  });
});

/** Shop 3 of fixture T: 36,000 g counted on 16/12, 90,000 g received, 3,000 g counted on 28/12 and the shop closed. */
async function shopThree(): Promise<string> {
  const id = await product();
  await clock("2026-12-10", "08:00");
  await deliver(id, 3, 1, 6000);
  await clock("2026-12-16", "21:00");
  await count(3, "2026-12-16", id, 36_000);
  for (const day of ["2026-12-17", "2026-12-22", "2026-12-26"]) {
    await clock(day, "08:00");
    await deliver(id, 3, 5, 30_000);
  }
  await clock("2026-12-28", "21:00");
  await count(3, "2026-12-28", id, 3000);
  await submitEntry(db, "day_finish", 3, "2026-12-28", {});
  return id;
}

describe("what an order rests on (DB46)", () => {
  it("M2: 123,000 g in 9 opening days", async () => {
    const id = await shopThree();
    expect(of((await inputs("2026-12-29")).counts, id)).toMatchObject([{ shop_id: 3, days: 9, first_quantity: 36_000, received: 90_000, last_quantity: 3000, transfers: 0, waste: 0, used: 123_000 }]);
  });

  it("M4: a pair of 7 opening days is used and one of 5 is not; crates without a price yet are received", async () => {
    const id = await product(5000);
    await clock("2026-12-17", "21:00");
    await count(3, "2026-12-17", id, 10_000);
    await clock("2026-12-19", "21:00");
    await count(3, "2026-12-19", id, 20_000);
    await clock("2026-12-22", "08:00");
    await deliver(id, 3, 4, 20_000, { draft: true });
    await clock("2026-12-26", "21:00");
    await count(3, "2026-12-26", id, 5000);
    // 18, 19, 21, 22, 23, 24, 26.
    expect(of((await inputs("2026-12-28")).counts, id)).toMatchObject([{ days: 7, first_quantity: 10_000, received: 20_000, used: 25_000 }]);
    await value(db, "public.void_stock_counts(array(select id from public.stock_counts where product_id = $1 and grams = 10000))", [id]);
    expect(of((await inputs("2026-12-28")).counts, id)).toEqual([]);
  });

  it("transfers and waste between two counts, dated when they happened; waste taken back is none", async () => {
    const id = await product(5000);
    await clock("2026-12-10", "21:00");
    await count(3, "2026-12-10", id, 50_000);
    await clock("2026-12-15", "12:00");
    const binned = crypto.randomUUID();
    for (const event of [binned, crypto.randomUUID()]) await value(db, "public.record_spoilage(p_event_id => $1, p_shop_id => 3::smallint, p_product_id => $2, p_grams => 1500)", [event, id]);
    const { transfer } = await value<{ transfer: { id: string } }>(db, "public.request_stock_transfer(3::smallint, 1::smallint, $1, 2)", [id]);
    await value(db, "public.approve_stock_transfer($1)", [transfer.id]);
    await clock("2026-12-19", "21:00");
    await count(3, "2026-12-19", id, 8000);
    await clock("2026-12-20", "10:00");
    await value(db, "public.void_spoilage($1)", [binned]);
    expect(of((await inputs("2026-12-21")).counts, id)).toMatchObject([{ days: 8, transfers: -10_000, waste: 1500, used: 50_000 - 10_000 - 1500 - 8000 }]);
  });

  it("a count more than 7 days on its way is none, nor one from before a restart, nor one of the market day itself", async () => {
    const id = await shopThree();
    await clock("2026-12-29", "07:00");
    await count(3, "2026-12-29", id, 1000, { at: await at("2026-12-29", "07:00"), context: "anytime" });
    expect(of((await inputs("2026-12-29")).counts, id)).toMatchObject([{ last_quantity: 3000 }]);
    expect(shopOf(await inputs("2026-12-29"), 3, id)).toMatchObject({ counted: 3000, quantity: 1000 });
    await clock("2027-01-08", "12:00");
    await submitEntry(db, "counts", 3, "2026-12-30", { context: "closing", items: [{ id: crypto.randomUUID(), product_id: id, counted_at: await at("2026-12-30", "20:45"), grams: 700 }] }, { at: await at("2026-12-30", "20:45") });
    expect(shopOf(await inputs("2027-01-09"), 3, id)).toMatchObject({ counted: 1000, basis: "none" });
    await value(db, "public.restart_shop_stock(3::smallint)");
    const after = await inputs("2027-01-09");
    expect(of(after.counts, id)).toEqual([]);
    expect(shopOf(after, 3, id)).toMatchObject({ counted: null, counted_at: null, counted_days_ago: null });
  });

  it("a use per day only between two closing counts; one at another hour shows the stock and no more (decision 91)", async () => {
    const id = await product();
    await clock("2026-12-10", "08:00");
    await count(3, "2026-12-10", id, 90_000, { at: await at("2026-12-10", "08:00"), context: "anytime" });
    await clock("2026-12-19", "21:00");
    await count(3, "2026-12-19", id, 10_000);
    expect(of((await inputs("2026-12-21")).counts, id)).toEqual([]);
    const other = await product();
    await clock("2026-12-10", "21:00");
    await count(3, "2026-12-10", other, 50_000);
    await clock("2026-12-19", "21:00");
    await count(3, "2026-12-19", other, 10_000);
    await clock("2026-12-21", "08:00");
    await count(3, "2026-12-21", other, 9000, { at: await at("2026-12-21", "08:00"), context: "anytime" });
    const b = await inputs("2026-12-22");
    expect(of(b.counts, other)).toMatchObject([{ days: 8, last_quantity: 10_000, used: 40_000 }]);
    expect(shopOf(b, 3, other)).toMatchObject({ counted: 9000, closing_day: null, counted_days_ago: 0 });
  });

  it("a stock that rests on a count more than 7 days late is not known, also where the till is on", async () => {
    const id = await product();
    await clock("2026-12-02", "08:00");
    await deliver(id, 1, 5, 30_000);
    for (const day of ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-14"]) {
      await clock(day, "12:00");
      await recordSale(db, { shopId: 1, items: [{ product_id: id, grams_sold: 1000, price_per_kg: 2 }] });
    }
    await clock("2026-12-14", "21:45");
    expect(shopOf(await inputs("2026-12-15"), 1, id)).toMatchObject({ basis: "current", quantity: 20_000 });
    await count(1, "2026-12-04", id, 1000);
    expect(shopOf(await inputs("2026-12-15"), 1, id)).toMatchObject({ basis: "none", counted: null });
  });

  it("crates left without a price are said, and are not sold out; those a count already holds are not named again (decision 92)", async () => {
    const id = await product(5000);
    await clock("2026-12-15", "08:00");
    await deliver(id, 3, 1, 5000);
    const inside = await deliver(id, 3, 2, 10_000, { draft: true });
    await clock("2026-12-15", "20:46");
    await count(3, "2026-12-15", id, 0);
    const mine = async (day: string) => {
      const b = await inputs(day);
      const h = await value<{ unpublished: { product_id: string; shop_id: number; crates: number }[] }>(db, "public.stock_history($1, $1)", ["2026-12-15"]);
      return { waiting: b.waiting.filter((w) => w.product_id === id).map((w) => [w.shop_id, w.crates, w.quantity]), since: shopOf(b, 3, id)?.arrived_since, unpublished: h.unpublished.filter((u) => u.product_id === id).map((u) => [u.shop_id, u.crates]) };
    };
    expect(await mine("2026-12-16")).toEqual({ waiting: [], since: false, unpublished: [] });
    await clock("2026-12-16", "08:00");
    const line = await deliver(id, 3, 4, 20_000, { draft: true });
    expect(await mine("2026-12-17")).toEqual({ waiting: [[3, 4, 20_000]], since: true, unpublished: [[3, 4]] });
    await publish(db, [inside, line].map((invoice_line_id) => ({ invoice_line_id, final_retail_price_per_kg: 2 })));
    expect(await mine("2026-12-17")).toEqual({ waiting: [], since: true, unpublished: [] });
    expect(shopOf(await inputs("2026-12-17"), 3, id)?.quantity).toBe(20_000);
    // The first delivery of a product to a shop: nothing is recorded there yet.
    const fresh = await product(5000);
    await deliver(fresh, 2, 3, 15_000, { draft: true });
    const b = await inputs("2026-12-17");
    expect([shopOf(b, 2, fresh), b.waiting.filter((w) => w.product_id === fresh).map((w) => w.crates)]).toEqual([undefined, [3]]);
    // A restart counted what is written down, and these were not.
    await clock("2026-12-16", "09:00");
    await value(db, "public.restart_shop_stock(2::smallint)");
    expect((await inputs("2026-12-17")).waiting.filter((w) => w.product_id === fresh)).toHaveLength(1);
  });

  it("a closing count made after midnight is of its evening", async () => {
    const id = await product();
    await clock("2026-12-24", "00:30");
    await submitEntry(db, "counts", 3, "2026-12-23", { context: "closing", items: [{ id: crypto.randomUUID(), product_id: id, counted_at: await at("2026-12-24", "00:30"), grams: 5000 }] });
    await clock("2026-12-28", "21:50");
    expect(shopOf(await inputs("2026-12-29"), 3, id)).toMatchObject({ counted_day: "2026-12-23", closing_day: "2026-12-23", counted_days_ago: 3 });
  });

  it("counted on Wednesday 23/12 for Tuesday 29/12: 3 days, whatever the hour", async () => {
    const id = await product();
    await clock("2026-12-23", "21:00");
    await count(3, "2026-12-23", id, 5000);
    for (const [day, time] of [["2026-12-28", "21:50"], ["2026-12-29", "04:30"], ["2026-12-29", "06:10"]]) {
      await clock(day, time);
      expect(shopOf(await inputs("2026-12-29"), 3, id)?.counted_days_ago, `${day} ${time}`).toBe(3);
    }
  });

  it("days with detail: not one of a total alone, not one the till was off for part of, none before a restart; every product and an unknown one says so", async () => {
    const id = await product();
    const sell = async (day: string, shop: number) => {
      await clock(day, "11:00");
      await recordSale(db, { shopId: shop, items: [{ product_id: id, grams_sold: 500, price_per_kg: 2 }] });
    };
    for (const day of ["2026-12-12", "2026-12-14", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28"]) await sell(day, 1);
    await sell("2026-12-23", 2);
    await clock("2026-12-23", "12:00");
    const { revision } = await value<{ revision: number }>(db, "public.feature_settings_snapshot()");
    await value(db, "public.set_feature_settings($1::jsonb, $2, 'owner')", [JSON.stringify([{ key: "till", shop_id: 2, enabled: false }]), revision]);
    await clock("2026-12-24", "20:00");
    await submitEntry(db, "scale_sales", 3, "2026-12-24", { day_from: "2026-12-24", scales: [{ scale_no: 1, printed_total: 300, was_reset: true }] });
    await clock("2026-12-28", "21:50");
    const days = async (day: string) => (await inputs(day)).detail_days.filter((d) => rowsOfToday.includes(d.shop_id)).map((d) => `${d.shop_id} ${d.day.slice(8)}`);
    const rowsOfToday = [1, 2, 3];
    // 12/12 is 17 days before the market.
    expect(await days("2026-12-29")).toEqual(["1 14", "1 22", "1 23", "1 24", "1 28"]);
    await clock("2026-12-29", "04:30");
    expect(await days("2026-12-29")).toEqual(["1 14", "1 22", "1 23", "1 24", "1 28"]);
    await db.query("insert into public.shop_stock_restarts (shop_id, day, restarted_at) values (1, '2026-12-23', $1)", [await at("2026-12-23", "09:00")]);
    expect(await days("2026-12-29")).toEqual(["1 23", "1 24", "1 28"]);
    await db.query("update public.products set is_active = false where id = $1", [id]);
    const b = await inputs("2026-12-29");
    expect(b.products.find((p) => p.id === id)).toMatchObject({ is_active: false });
    expect([b.costs.some((c) => c.product_id === id), b.counts.some((c) => c.product_id === id)]).toEqual([false, false]);
    expect(b.opens).toEqual({ 1: true, 2: true, 3: true });
    expect((await inputs("2027-01-03")).opens).toEqual({ 1: false, 2: false, 3: false });
  });
});

/** The arithmetic of LMO.md section 4 for one product by weight, in its order: an example for L3, and what the property below compares. */
export function crates(b: BuyingInputs, sold: readonly { shop_id: number; day: string; grams: number }[], id: string, o: { weekday: number; crate: number }): number {
  let need = 0;
  for (const shop of [1, 2, 3]) {
    const row = shopOf(b, shop, id);
    if (!row || !b.opens[shop]) continue;
    const days = b.detail_days.filter((d) => d.shop_id === shop).map((d) => d.day).filter((d) => d >= addDays(b.day, -7));
    const estimate = of(b.counts, id).find((e) => e.shop_id === shop);
    let perDay: number;
    let stock = row.quantity;
    if (days.length >= 4) perDay = sold.filter((s) => s.shop_id === shop && days.includes(s.day)).reduce((a, s) => a + s.grams, 0) / days.length;
    else if (estimate && row.counted_days_ago !== null && row.counted_days_ago <= 3) {
      perDay = estimate.used / estimate.days;
      stock = Math.max(0, row.quantity - Math.round(perDay * o.weekday) * row.counted_days_ago);
    } else continue;
    need += perDay * o.weekday * 1.1 - Math.max(0, stock);
  }
  return Math.max(0, Math.ceil(Math.ceil(need) / o.crate));
}
export async function soldOf(client: PGlite, id: string, from: string, to: string) {
  const { days } = await value<{ days: { shop_id: number; product_id: string; day: string; sold_grams: number }[] }>(client, "public.stock_history($1, $2)", [from, to]);
  return days.filter((d) => d.product_id === id).map((d) => ({ shop_id: d.shop_id, day: d.day, grams: d.sold_grams }));
}

describe("fixture T of LMO.md, to the crate", () => {
  it("4 crates at 21:50, 04:30, 05:10 and 06:10", async () => {
    const id = await shopThree();
    for (const [i, day] of ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-28"].entries()) {
      for (const [shop, left] of [[1, 5000], [2, 4000]] as const) {
        await clock(day, "08:30");
        if (i === 0) await deliver(id, shop, 5, 50_000 + left);
        await clock(day, "12:00");
        await recordSale(db, { shopId: shop, items: [{ product_id: id, grams_sold: 10_000, price_per_kg: 2 }] });
      }
    }
    for (const [day, time] of [["2026-12-28", "21:50"], ["2026-12-29", "04:30"], ["2026-12-29", "05:10"], ["2026-12-29", "06:10"]]) {
      await clock(day, time);
      const b = await inputs("2026-12-29");
      expect(crates(b, await soldOf(db, id, "2026-12-14", "2026-12-28"), id, { weekday: 0.85, crate: 6000 }), `${day} ${time}`).toBe(4);
      expect(shopOf(b, 3, id)).toMatchObject({ basis: "current", counted: 3000, counted_days_ago: 0 });
    }
  });
});

describe("stock_history by when it happened (DB47)", () => {
  interface History {
    opening: { shop_id: number; product_id: string; grams: number }[];
    days: { shop_id: number; product_id: string; day: string; net_grams: number; sold_grams: number; count_grams: number }[];
  }
  const history = async (from: string, to: string, id: string) => {
    const h = await value<History>(db, "public.stock_history($1, $2)", [from, to]);
    return { opening: h.opening.filter((o) => o.product_id === id).map((o) => o.grams), days: h.days.filter((d) => d.product_id === id).map((d) => [d.day.slice(8), d.net_grams, d.sold_grams, d.count_grams]).sort() };
  };

  it("waste of 21:00 that arrives the next day is of the evening, also before the first day asked for", async () => {
    const id = await product();
    await clock("2026-12-28", "08:00");
    await deliver(id, 1, 5, 30_000);
    await clock("2026-12-29", "09:00");
    await submitEntry(db, "waste", 1, "2026-12-28", { product_id: id, entry: "typed", grams: 2000 }, { at: await at("2026-12-28", "21:00") });
    expect((await history("2026-12-28", "2026-12-29", id)).days).toEqual([["28", 28_000, 0, 0]]);
    expect(await history("2026-12-29", "2026-12-29", id)).toEqual({ opening: [28_000], days: [] });
  });

  it("a count is told apart from what was received, and one after midnight is of its evening", async () => {
    const id = await product();
    await clock("2026-12-28", "08:00");
    await deliver(id, 3, 5, 30_000);
    await clock("2026-12-29", "00:30");
    await submitEntry(db, "counts", 3, "2026-12-28", { context: "closing", items: [{ id: crypto.randomUUID(), product_id: id, counted_at: await at("2026-12-29", "00:30"), grams: 9000 }] });
    expect((await history("2026-12-28", "2026-12-29", id)).days).toEqual([["28", 9000, 0, -21_000]]);
  });
});
