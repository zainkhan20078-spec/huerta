import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import type { TillEventPayload } from "@/lib/closing/events";
import { knowsProducts, productsProblem, restOf, scaleQuestion } from "@/lib/closing/questions";
import { ClosingInfoSchema, OtherPriceDifferencesSchema } from "@/lib/closing/types";
import { ShopDaysSchema } from "@/lib/shop-day";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, refusal, rows, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/**
 * Migration 20270102100000: the products of a shop's own scale, for the owner (E3), and the prices it may still have had (K3).
 * Shop 3 on its scale; tomato and pear cost 1.00 EUR/kg and are sold at 2.00 and 3.00. The clock stands at 22:00.
 */
const DAY = "2026-12-28";
const day = (n: number) => addDays(DAY, n);
let db: PGlite;
let tomato: string;
let pear: string;
let cola: string;

beforeEach(async () => {
  db = await createTestDb({ clock: true });
  await setNow(db, "2026-12-10T08:00:00Z");
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, "2026-11-01");
  tomato = await createProduct(db, { name: "Tomate Daniela", pricePerKg: 2 });
  pear = await createProduct(db, { name: "Pera Conferencia", pricePerKg: 3 });
  cola = await createProduct(db, { name: "Cola", category: "Envasados", active: false });
  await db.query("update public.products set units_per_case = 12, unit_price = 1.5, offer_units = 2, offer_price = 2.8, iva_percent = 21, is_active = true where id = $1", [cola]);
  for (const [id, unit] of [[tomato, false], [pear, false], [cola, true]] as const) {
    await db.query("with i as (insert into public.invoices (source, status) values ('manual', 'published') returning id) insert into public.invoice_lines (invoice_id, product_id, crates_bought, sold_by, total_weight_grams, cost_per_kg, final_retail_price_per_kg, units_per_case, cost_per_unit, final_unit_price, iva_percent, status, published_at) select i.id, $1, 10, case when $2 then 'unit' else 'weight' end, case when not $2 then 100000 end, case when not $2 then 1 end, case when not $2 then 2 end, case when $2 then 12 end, case when $2 then 1 end, case when $2 then 1.5 end, case when $2 then 21 else 4 end, 'published', now() from i", [id, unit]);
    await db.query(`insert into public.inventory_ledger (shop_id, product_id, ${unit ? "units_delta" : "grams_delta"}, movement_type, reference_id) values (3, $1, $2, 'unloading', gen_random_uuid())`, [id, unit ? 120 : 100_000]);
  }
  await clock(DAY, "22:00");
  return () => db.close();
});

const clock = async (d: string, time: string) => setNow(db, await madridInstant(db, d, time));
type Payload = TillEventPayload<"scale_sales">;
type Scale = Extract<Payload["scales"][number], { printed_total: number }>;
type Products = NonNullable<Scale["products"]>;
const scale = (printed_total: number, o: Partial<Scale> = {}): Scale => ({ scale_no: 1, printed_total, was_reset: true, ...o });
const kg = (product_id: string | undefined, grams: number, amount: number, o: object = {}) => ({ ...(product_id ? { product_id } : {}), grams, amount, ...o });
const paper = (list: Products["rows"], o: Partial<Products> = {}): Products => ({
  articles: list.length, grams: list.reduce((a, r) => a + (r.grams ?? 0), 0), amount: Math.round(list.reduce((a, r) => a + r.amount, 0) * 100) / 100, rows: list, ...o,
});
const type = (d: string, scales: Payload["scales"], o: Partial<Payload> & { actor?: "staff" | "owner"; at?: string } = {}) => {
  const { actor = "owner", at, ...rest } = o;
  return submitEntry(db, "scale_sales", 3, d, { day_from: d, scales, ...rest }, { actor, at });
};
const stock = async (id: string) => Number(await value(db, "(select coalesce(grams, units) from public.stock_levels where shop_id = 3 and product_id = $1)", [id]));
const shopDay = async (d: string) => ShopDaysSchema.parse(await value(db, "public.shop_day_sales($1, $1)", [d]))[2];
const TWO = () => [kg(tomato, 10_000, 20, { code: "12" }), kg(pear, 4_000, 12, { code: "31" })];

describe("they are the takings of the scale, or nothing is stored (DB52)", () => {
  it("2 articles, 14,000 kg, 32,00 less 2,00 of discounts: stock to the gram, a day known by product, its margin", async () => {
    const res = await type(DAY, [scale(30, { products: paper(TWO(), { discounts: 2 }) })]);
    expect(res.result).toMatchObject({ takings: 30, has_products: true });
    expect([await stock(tomato), await stock(pear)]).toEqual([90_000, 96_000]);
    // 14 kg at 1.045 with tax: 30.00 - 14.63.
    expect(await shopDay(DAY)).toMatchObject({ state: "detail", revenue: 30, gross_margin_eur: 15.37, lines: 2, lines_without_cost: 0 });
    expect(await rows(db, "select code, product_id from public.scale_codes order by code")).toEqual([{ code: "12", product_id: tomato }, { code: "31", product_id: pear }]);
    expect(await rows(db, "select printed_articles as n, printed_grams::int as g, printed_amount::float8 as a, discounts_amount::float8 as d, no_product_amount as x from public.scale_reports")).toEqual([{ n: 2, g: 14_000, a: 32, d: 2, x: null }]);
    // Before anything that was counted that day.
    expect(await value(db, "(select bool_and(happened_at = private.start_of_business($1)) from public.inventory_ledger where movement_type = 'sale')", [DAY])).toBe(true);
  });

  it("rows of 20,00 under 592,40 are refused, and 617,30 only with its 24,90 of discounts; staff never send any", async () => {
    const wrong = (total: number, products: Products) => type(DAY, [scale(total, { products })]);
    const detail = async (p: Promise<unknown>) => p.then(() => null, (e: { message: string; detail?: string }) => [e.message, JSON.parse(e.detail ?? "null")?.what]);
    expect(await detail(wrong(592.4, paper([kg(tomato, 10_000, 20)])))).toEqual(["SCALE_TOTALS_MISMATCH", "amount"]);
    const big = paper([kg(tomato, 100_000, 400), kg(pear, 60_000, 217.3)]);
    expect(await detail(wrong(592.4, big))).toEqual(["SCALE_TOTALS_MISMATCH", "amount"]);
    expect(await detail(wrong(32, paper(TWO(), { articles: 3 })))).toEqual(["SCALE_TOTALS_MISMATCH", "articles"]);
    expect(await detail(wrong(32, paper(TWO(), { amount: 32.65 })))).toEqual(["SCALE_TOTALS_MISMATCH", "amount"]);
    expect(await detail(wrong(32, paper(TWO(), { grams: 14_300 })))).toEqual(["SCALE_TOTALS_MISMATCH", "weight"]);
    expect(await refusal(type(DAY, [scale(32, { products: paper(TWO()) })], { actor: "staff" }))).toBe("OWNER_ONLY");
    expect([await value(db, "(select count(*)::int from public.scale_bookings)"), await stock(tomato)]).toEqual([0, 100_000]);
    expect((await wrong(592.4, { ...big, discounts: 24.9 })).result).toMatchObject({ takings: 592.4, has_products: true });
  });

  it("asks once about what is missing up to 1 %, and the tablet asks the same", async () => {
    const info = ClosingInfoSchema.parse(await value(db, "public.closing_info(3::smallint, $1)", [DAY]));
    for (const [total, products] of [[32, paper(TWO(), { amount: 32.16, grams: 14_120 })], [32.3, paper(TWO())]] as const) {
      const payload: Payload = { day_from: DAY, scales: [scale(total, { products })] };
      const question = { question: "unexplained", data: { scale_no: 1, ...restOf(products, total) } };
      delete (question.data as { articles?: number }).articles;
      expect(await refusal(type(DAY, payload.scales))).toEqual(question);
      expect(scaleQuestion(payload, DAY, info)).toEqual(question);
    }
    expect((await type(DAY, [scale(32.3, { products: paper(TWO()) })], { answers: { unexplained: "accept" } })).result).toMatchObject({ has_products: true });
  });

  it("an article Huerta does not know is money of the day and no stock; saying so unlinks its code", async () => {
    await type(DAY, [scale(35, { products: paper([...TWO(), kg(undefined, 500, 3, { code: "57", name: "Romero" })]) })]);
    expect(await rows(db, "select product_id, printed_name, amount::float8 as amount, list_price_per_kg from public.scale_report_rows where code = '57'")).toEqual([{ product_id: null, printed_name: "Romero", amount: 3, list_price_per_kg: null }]);
    expect(await value(db, "(select count(*)::int from public.inventory_ledger where movement_type = 'sale')")).toBe(2);
    expect(await shopDay(DAY)).toMatchObject({ state: "detail", revenue: 35, lines: 3, lines_without_cost: 1 });
    // 12 is no product of ours after all, and 31 another one.
    const [{ id }] = await rows<{ id: string }>(db, "select id from public.scale_bookings");
    await type(DAY, [scale(32, { products: paper([kg(undefined, 10_000, 20, { code: "12" }), kg(tomato, 4_000, 12, { code: "31" })]) })], { replaces: id });
    expect(await rows(db, "select code, product_id from public.scale_codes order by code")).toEqual([{ code: "31", product_id: tomato }]);
    expect([await stock(tomato), await stock(pear)]).toEqual([96_000, 100_000]);
  });

  it("money without a product: a few bags leave the day known, more than a tenth does not (decision 24)", async () => {
    const products = (bags: number) => paper([kg(tomato, 10_000, 20)], { no_product: bags });
    for (const [bags, known] of [[2.2, true], [2.3, false], [572.4, false]] as const) {
      const total = Math.round((20 + bags) * 100) / 100;
      const payload: Payload = { day_from: DAY, scales: [scale(total, { products: products(bags) })] };
      const standing = await rows<{ id: string }>(db, "select id from public.scale_bookings where replaced_at is null");
      const { result } = await type(DAY, payload.scales, { answers: { much_higher: "yes" }, ...(standing[0] ? { replaces: standing[0].id } : {}) });
      expect([bags, (result as { has_products: boolean }).has_products, knowsProducts(payload), (await shopDay(DAY)).state]).toEqual([bags, known, known, known ? "detail" : "total"]);
      // The rows are kept all the same, once.
      expect(await stock(tomato)).toBe(90_000);
    }
  });

  it("a row nobody knows is money without a product: 95 of 100 € on an unknown code leave the day a total", async () => {
    let standing: string | undefined;
    for (const [unknown, bags, known] of [[10, 0, true], [10.01, 0, false], [6, 4, true], [6, 4.01, false], [95, 0, false]] as const) {
      const products = paper([kg(tomato, 1_000, Math.round((100 - unknown - bags) * 100) / 100), kg(undefined, 1_000, unknown, { code: "57" })], bags ? { no_product: bags } : {});
      const payload: Payload = { day_from: DAY, scales: [scale(100, { products })], ...(standing ? { replaces: standing } : {}) };
      const { event_id, result } = await type(DAY, payload.scales, standing ? { replaces: standing } : {});
      standing = event_id;
      expect([unknown, bags, (result as { has_products: boolean }).has_products, knowsProducts(payload)]).toEqual([unknown, bags, known, known]);
    }
  });

  it("two scales: known only when both have theirs", async () => {
    const one = scale(20, { products: paper([kg(tomato, 10_000, 20)]) });
    const first = await type(DAY, [one, scale(12, { scale_no: 2 })]);
    expect([first.result, (await shopDay(DAY)).state]).toMatchObject([{ has_products: false }, "total"]);
    const both = [one, scale(12, { scale_no: 2, products: paper([kg(pear, 4_000, 12)]) })];
    expect((await type(DAY, both, { replaces: first.event_id })).result).toMatchObject({ has_products: true });
    expect([await stock(tomato), await stock(pear), await shopDay(DAY)]).toMatchObject([90_000, 96_000, { state: "detail", revenue: 32 }]);
    // One that was not used has none to give.
    expect(knowsProducts({ day_from: DAY, scales: [one, { scale_no: 2, unused: true }] })).toBe(true);
  });

  it("a paper of two days, the wrong unit, a code twice or a product that is not there: refused", async () => {
    const products = paper([kg(tomato, 10_000, 20)]);
    expect(await refusal(type(DAY, [scale(20, { products })], { day_from: day(-1) }))).toBe("INVALID_PAYLOAD");
    await type(day(-1), [scale(15, { was_reset: false })]);
    expect(await refusal(type(DAY, [scale(20, { products, deducts: true })]))).toBe("INVALID_PAYLOAD");
    const none = { answers: { skipped_day: "only_today", includes_previous: "only_today" } } as const;
    for (const row of [kg(cola, 1000, 20), { product_id: tomato, units: 3, amount: 20 }]) expect(await refusal(type(DAY, [scale(20, { deducts: false, products: paper([row]) })], none))).toBe("INVALID_PAYLOAD");
    expect(await refusal(type(DAY, [scale(32, { deducts: false, products: paper([kg(tomato, 1, 20, { code: "1" }), kg(pear, 1, 12, { code: "1" })]) })], none))).toBe("INVALID_PAYLOAD");
    expect(await refusal(type(DAY, [scale(20, { deducts: false, products: paper([kg(randomUUID(), 1000, 20)]) })], none))).toBe("UNKNOWN_PRODUCT");
  });
});

describe("putting right and taking back", () => {
  it("the stock follows each time, a count after it stands, and the entry sent again changes nothing", async () => {
    const id = randomUUID();
    const send = (event: string, products: Products, o: object = {}) => submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [scale(products.amount, { products })], ...o }, { actor: "owner", id: event, at: "2026-12-28T20:30:00.000Z" });
    await send(id, paper(TWO()));
    expect((await send(id, paper(TWO()))).duplicate).toBe(true);
    expect(await stock(tomato)).toBe(90_000);
    await submitEntry(db, "counts", 3, DAY, { context: "closing", items: [{ id: randomUUID(), product_id: pear, counted_at: "2026-12-28T20:45:00.000Z", grams: 50_000 }] }, { at: "2026-12-28T20:45:00.000Z" });
    const second = randomUUID();
    await send(second, paper([kg(tomato, 12_000, 24), kg(pear, 5_000, 15)]), { replaces: id });
    expect([await stock(tomato), await stock(pear)]).toEqual([88_000, 50_000]);
    await value(db, "public.void_scale_booking($1)", [second]);
    await value(db, "public.void_scale_booking($1)", [second]);
    expect([await stock(tomato), await stock(pear), (await shopDay(DAY)).state]).toEqual([100_000, 50_000, "missing"]);
    expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
    // Two bookings of two rows, each taken back once.
    expect(await value(db, "(select count(*)::int from public.inventory_ledger where movement_type = 'sale')")).toBe(8);
    const close = await value<{ stock: { product_id: string; sold_grams: number }[] }>(db, "public.day_close($1)", [DAY]);
    expect(close.stock.filter((s) => s.sold_grams !== 0)).toEqual([]);
  });

  it("36,000 kg one evening and 20,000 the next: 500 g short once 15,500 are typed, and what was counted stays the stock", async () => {
    const counted = async (d: string, grams: number) => {
      await clock(d, "20:45");
      await submitEntry(db, "counts", 3, d, { context: "closing", items: [{ id: randomUUID(), product_id: tomato, counted_at: await madridInstant(db, d, "20:45"), grams }] });
      await clock(d, "21:30");
      await submitEntry(db, "day_finish", 3, d, {});
    };
    const difference = async () => (await value<{ day: string; difference: number | null }[]>(db, "public.day_counts($1, $1)", [DAY]))[0].difference;
    await counted(day(-1), 36_000);
    await counted(DAY, 20_000);
    expect(await difference()).toBeNull();
    await clock(day(1), "09:00");
    await type(DAY, [scale(31, { products: paper([kg(tomato, 15_500, 31)]) })]);
    expect([await difference(), await stock(tomato)]).toEqual([-500, 20_000]);
    const close = await value<{ stock: { product_id: string; opening_grams: number; sold_grams: number; count_grams: number; closing_grams: number }[] }>(db, "public.day_close($1)", [DAY]);
    expect(close.stock.find((s) => s.product_id === tomato)).toMatchObject({ opening_grams: 36_000, sold_grams: 15_500, count_grams: -500, closing_grams: 20_000 });
  });

  it("an older evening put right does not touch what a code is today, unless no later one has it", async () => {
    const answers = { skipped_day: "only_today", includes_previous: "only_today", much_higher: "yes", repeat: "yes_today" } as const;
    const codes = () => rows(db, "select code, product_id from public.scale_codes order by code");
    const old = await type(day(-7), [scale(32, { products: paper(TWO()) })], { answers });
    const today = await type(DAY, [scale(20, { products: paper([kg(pear, 10_000, 20, { code: "12" })]) })], { answers });
    // Of last week: 12 was tomato, 31 nothing of ours, 40 a pear.
    const corrected = [kg(tomato, 10_000, 20, { code: "12" }), kg(undefined, 1_000, 2, { code: "31" }), kg(pear, 3_000, 10, { code: "40" })];
    const again = await type(day(-7), [scale(32, { products: paper(corrected) })], { answers, replaces: old.event_id });
    expect(await codes()).toEqual([{ code: "12", product_id: pear }, { code: "40", product_id: pear }]);
    // Nor does it take 12 away; a later evening that no longer stands says nothing.
    const unknown = () => [scale(32, { products: paper([kg(undefined, 10_000, 2, { code: "12" }), kg(pear, 9_000, 30)]) })];
    const third = await type(day(-7), unknown(), { answers, replaces: again.event_id });
    expect(await codes()).toContainEqual({ code: "12", product_id: pear });
    await value(db, "public.void_scale_booking($1)", [today.event_id]);
    await type(day(-7), unknown(), { answers, replaces: third.event_id });
    expect(await codes()).toEqual([{ code: "40", product_id: pear }]);
  });

  it("staff do not throw the products away with another total; the owner may", async () => {
    const first = await type(DAY, [scale(32, { products: paper(TWO()) })]);
    expect(await refusal(type(DAY, [scale(40)], { actor: "staff", replaces: first.event_id }))).toBe("OWNER_ONLY");
    await type(DAY, [scale(40)], { replaces: first.event_id });
    expect([await stock(tomato), await shopDay(DAY)]).toMatchObject([100_000, { state: "total", revenue: 40 }]);
  });

  it("an earlier evening typed later cannot reach into a paper whose products are known", async () => {
    await type(day(-2), [scale(10)]);
    await type(DAY, [scale(32, { products: paper(TWO()) })], { answers: { skipped_day: "only_today", includes_previous: "only_today" } });
    const late = (later_total?: "includes_this" | "only_its_own") => type(day(-1), [scale(12, { was_reset: false })], { answers: { ...(later_total ? { later_total } : {}) } });
    expect(await refusal(late())).toBe("SCALE_TOTAL_IN_USE");
    expect(await refusal(late("includes_this"))).toBe("SCALE_TOTAL_IN_USE");
    await late("only_its_own");
    expect([(await shopDay(DAY)).revenue, (await shopDay(day(-1))).revenue]).toEqual([32, 12]);
  });
});

describe("list, cost and old prices (DB53)", () => {
  const differences = async (d = DAY) => OtherPriceDifferencesSchema.parse((await value<{ other_price_differences: unknown }>(db, "public.day_close($1)", [d])).other_price_differences);
  const price = (id: string, p: object) => db.query("select public.set_product_price($1, $2::jsonb)", [id, JSON.stringify(p)]);

  it("12,400 kg for 24,18 with a list of 2,15 and 1,95 before: the old price is the whole of it", async () => {
    await clock(day(-10), "08:00");
    await price(tomato, { price_per_kg: 1.95 });
    await clock(DAY, "07:40");
    await price(tomato, { price_per_kg: 2.15 });
    // Published after closing: tomorrow's.
    await clock(DAY, "21:45");
    await price(tomato, { price_per_kg: 2.6 });
    await clock(DAY, "22:00");
    await type(DAY, [scale(24.18, { products: paper([kg(tomato, 12_400, 24.18)]) })]);
    expect(await differences()).toEqual([
      { source: "scale", shop_id: 3, product_id: tomato, grams: 12_400, units: null, amount: 24.18, list_amount: 26.66, difference: -2.48,
        // 2.00 stood until ten days ago, which is within the fourteen.
        old_prices: [{ price: 1.95, offer_units: null, offer_price: null, amount: 24.18 }, { price: 2, offer_units: null, offer_price: null, amount: 24.8 }] },
    ]);
  });

  it("a price over for more than 14 days is not among them, and a product with one price has none", async () => {
    await clock(day(-15), "08:00");
    await price(tomato, { price_per_kg: 1.5 });
    await clock(DAY, "22:00");
    await type(DAY, [scale(32, { products: paper(TWO().map((r) => (r.product_id === tomato ? { ...r, amount: 20 } : r))) })]);
    expect((await differences()).map((d) => [d.product_id, d.old_prices])).toEqual([[tomato, []]]);
  });

  it("10 colas for 14,00 to 15,00 € are right on a scale: nobody knows the tickets; an old offer belongs to its price", async () => {
    await clock(day(-3), "08:00");
    await price(cola, { offer: { units: 2, price: 2.5 } });
    let standing: string | undefined;
    const seen = [];
    for (const amount of [14, 14.6, 15, 12.5, 13.8, 15.2]) {
      await clock(DAY, "22:00");
      if (amount === 14) await price(cola, { offer: { units: 2, price: 2.8 } });
      // The price of today was published after closing: put it before.
      await db.query("update public.product_prices set valid_from = $1 where product_id = $2 and valid_from > $1", [await madridInstant(db, DAY, "07:00"), cola]);
      standing = (await type(DAY, [scale(amount, { products: paper([{ product_id: cola, units: 10, amount }]) })], standing ? { replaces: standing } : {})).event_id;
      seen.push((await differences()).map((d) => [d.list_amount, d.difference, d.old_prices!.map((o) => [o.offer_price, o.amount])]));
      expect(await stock(cola)).toBe(110);
    }
    // 12.50 is five times the old offer; of what neither price explains, the old one comes as near as it can.
    const old = (amount: number) => [[2.5, amount]];
    expect(seen).toEqual([[], [], [], [[14, -1.5, old(12.5)]], [[14, -0.2, old(13.8)]], [[15, 0.2, old(15)]]]);
    expect(await value(db, "(select array_agg(list_line_total::float8 order by b.made_at, b.id) from public.scale_report_rows w join public.scale_reports r on r.id = w.report_id join public.scale_bookings b on b.id = r.booking_id where b.replaced_at is null)")).toEqual([15]); // the nearest right amount
  });

  it("«Ofertas» counts as it was at each moment: an offer switched off this morning is an old price, and one switched on again ended nothing", async () => {
    const offers = (enabled: boolean) => db.query("select public.set_feature_settings($1::jsonb, coalesce((select max(id) from public.feature_setting_changes), 0)::int, 'owner')", [JSON.stringify([{ key: "offers", shop_id: null, enabled }])]);
    const ten = async (amount: number, replaces?: string) => (await type(DAY, [scale(amount, { products: paper([{ product_id: cola, units: 10, amount }]) })], replaces ? { replaces } : {})).event_id;
    await clock(DAY, "07:00");
    await offers(false);
    await clock(DAY, "22:00");
    const first = await ten(14);
    expect(await differences()).toMatchObject([{ list_amount: 15, difference: -1, old_prices: [{ price: 1.5, offer_units: 2, offer_price: 2.8, amount: 14 }] }]);
    // Switched on before the shop shut: 14.00 is right, and 16.00 has the time without the offer beside it.
    await db.query("update public.feature_setting_changes set changed_at = $1 where key = 'offers'", [await madridInstant(db, day(-2), "07:00")]);
    await clock(DAY, "12:00");
    await offers(true);
    await clock(DAY, "22:00");
    const second = await ten(14, first);
    expect(await differences()).toEqual([]);
    await ten(16, second);
    expect((await differences())[0].old_prices).toEqual([{ price: 1.5, offer_units: null, offer_price: null, amount: 15 }]);
  });

  it("the cost is that day's, or the first after it for goods sold before they had a price", async () => {
    const grape = await createProduct(db, { name: "Uva", active: false });
    const never = await createProduct(db, { name: "Kiwi", active: false });
    const bought = (id: string, cost: number) => db.query("with i as (insert into public.invoices (source, status) values ('manual', 'published') returning id) insert into public.invoice_lines (invoice_id, product_id, crates_bought, total_weight_grams, cost_per_kg, final_retail_price_per_kg, status, published_at) select i.id, $1, 1, 10000, $2, 3, 'published', now() from i", [id, cost]);
    await clock(day(1), "08:00");
    await bought(grape, 2);
    await bought(tomato, 9);
    await clock(day(2), "08:00");
    await bought(grape, 5);
    await type(DAY, [scale(39, { products: paper([kg(tomato, 10_000, 20), { product_id: cola, units: 8, amount: 12 }, kg(grape, 1000, 3), kg(never, 1000, 4)]) })]);
    expect(await rows(db, "select coalesce(cost_per_kg_snapshot, cost_per_unit_snapshot)::float8 as cost from public.scale_report_rows order by line_no")).toEqual([{ cost: 1.045 }, { cost: 1.262 }, { cost: 2.09 }, { cost: null }]);
  });
});

it("the tablet says whether the rows can be booked, as the server does", () => {
  const products = paper(TWO());
  expect([productsProblem(products, 32), productsProblem(products, 31.69), productsProblem(products, 31.68), productsProblem({ ...products, discounts: 2 }, 30)]).toEqual([null, null, "amount", null]);
});
