import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { BuyingInputsSchema } from "@/lib/buying";
import { DraftSoldByInputSchema, DraftSoldByResultSchema, ManualUnitItemInputSchema, PublishUnitItemSchema } from "@/lib/contracts";
import { switchValue } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { PriceBookSchema } from "@/lib/price-book";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, EVERY_DAY, expectPgError, expectRpcError, madridInstant, recordSale, rows, setNow, setOpeningDays, setTills, submitEntry, unload, value } from "./helpers";

/**
 * Migrations 20270102000000 and 20270102200000: goods sold by unit are received, priced, counted and bought.
 * "Cola": case of 12, 1.50 € each, 2 for 2.80 €. The clock stands at 10:00 of a Tuesday.
 */
const DAY = "2026-12-29";
let db: PGlite;
beforeEach(async () => {
  db = await createTestDb({ clock: true });
  await setNow(db, await madridInstant(db, DAY, "10:00"));
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, "2026-11-01");
  return () => db.close();
});

interface Line { invoice_line_id: string; product_id: string; needs_review: boolean }
let invoice = 0;
const ingest = async (...lines: object[]) =>
  (await value<{ lines: Line[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify({ supplier_name: "Bebidas Demo", invoice_number: `N${(invoice += 1)}`, invoice_date: DAY, lines })])).lines;
const cases = (name: string, o: object = {}) => ({ normalized_product_name: name, category_bracket: "Envasados", crates_bought: 3, line_amount: 36, units_per_case: 12, iva_percent: 21, ...o });
const kilos = (name: string, o: object = {}) => ({ normalized_product_name: name, category_bracket: "Hortaliza", crates_bought: 2, total_weight_grams: 20_000, cost_per_kg: 1, final_retail_price_per_kg: 1.41, ...o });
const publish = (...items: object[]) => value<{ published: { product_id: string }[]; skipped: { reason: string }[] }>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify(items.map((i) => ({ markup_percent: 35, is_promo: false, ...i })))]);
const byHand = (o: object) => value<Omit<Line, "needs_review">>(db, "public.create_manual_item($1::jsonb)", [JSON.stringify({ markup_percent: 35, is_promo: false, crates_by_shop: { 1: 1 }, ...o })]);
const setPrice = (id: string, price: object) => db.query("select public.set_product_price($1, $2::jsonb)", [id, JSON.stringify(price)]);
const product = async (id: string) => (await rows<Record<string, unknown>>(db, "select sold_by, category_bracket as category, units_per_case, min_units, unit_price::float8 as price, offer_units, offer_price::float8 as offer_price, iva_percent as iva, is_active from public.products where id = $1", [id]))[0];
const draft = async (id: string) => (await rows<Record<string, unknown>>(db, "select sold_by, units_per_case, line_amount::float8 as amount, cost_per_unit::float8 as unit_cost, total_weight_grams::int as grams, cost_per_kg::float8 as kilo_cost, final_unit_price::float8 as unit_price, final_retail_price_per_kg::float8 as kilo_price, iva_percent as iva, needs_review as review from public.invoice_lines where id = $1", [id]))[0];
const soldBy = async (input: object) => {
  const v = DraftSoldByInputSchema.parse(input);
  return DraftSoldByResultSchema.parse(
    await value(db, "public.set_draft_sold_by(p_invoice_line_id => $1, p_sold_by => $2, p_units_per_case => $3, p_total_weight_grams => $4, p_category_bracket => $5::public.product_category)", [
      v.invoice_line_id, v.sold_by, v.sold_by === "unit" ? v.units_per_case : null, v.sold_by === "weight" ? v.total_weight_grams : null, v.sold_by === "weight" ? (v.category_bracket ?? null) : null,
    ]),
  );
};
/** Published, with 36 units in Shop 1. */
async function cola(o: object = {}): Promise<string> {
  const [line] = await ingest(cases(`Cola ${randomUUID().slice(0, 8)}`));
  await unload(db, line.invoice_line_id, 1, 3);
  await publish({ invoice_line_id: line.invoice_line_id, final_unit_price: 1.5, offer_units: 2, offer_price: 2.8, ...o });
  return line.product_id;
}
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { message: string }) => e.message);

describe("sold by unit is «Envasados», both ways (DB51)", () => {
  it("refuses a product by unit in another category, and a weighed one in this", async () => {
    const pear = await createProduct(db, { name: "Pera" });
    await expectPgError(db.query("update public.products set category_bracket = 'Envasados' where id = $1", [pear]), /products_unit_category_check/);
    await expectPgError(db.query("insert into public.products (name, category_bracket, sold_by) values ('Lata', 'Otros', 'unit')"), /products_unit_category_check/);
  });

  it("a line without a weight goes there whatever the reader said; one with a weight never does, and is looked at", async () => {
    const lines = await ingest(cases("Refresco", { category_bracket: "Otros" }), kilos("Arroz", { category_bracket: "Envasados" }), kilos("Tomate"));
    expect(await Promise.all(lines.map(async (l) => [(await product(l.product_id)).sold_by, (await product(l.product_id)).category, l.needs_review]))).toEqual([
      ["unit", "Envasados", false], ["weight", "Otros", true], ["weight", "Hortaliza", false],
    ]);
  });

  it("the same name is the same product, whatever its case and spaces; how it is sold is settled once", async () => {
    const id = await cola();
    const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
    const [again, heavy] = await ingest(cases(`  ${name.toUpperCase()} `), kilos(name.toLowerCase()));
    expect([again.product_id, heavy.product_id, heavy.needs_review]).toEqual([id, id, true]);
    expect(await code(byHand({ product_name: name, category_bracket: "Otros", total_weight_grams: 5000, cost_per_kg: 1, final_retail_price_per_kg: 2 }))).toBe("PRODUCT_UNIT_FIXED");
    const tomato = await createProduct(db, { name: "Tomate Rama" });
    await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type) values (1, $1, 1000, 'unloading')", [tomato]);
    expect(await code(byHand({ sold_by: "unit", product_name: "tomate  rama", units_per_case: 6, cost_per_case: 6, final_unit_price: 2 }))).toBe("PRODUCT_UNIT_FIXED");
    expect(await value(db, "(select count(*)::int from public.products)")).toBe(2);
  });

  it("by hand nobody asks for the category of goods by unit, and one that says something else is refused", async () => {
    const item = { sold_by: "unit", product_name: "Miel 500 g", units_per_case: 6, cost_per_case: 22.2, final_unit_price: 5.95, iva_percent: 10 };
    expect(await code(byHand({ ...item, category_bracket: "Otros" }))).toBe("INVALID_PAYLOAD");
    expect(await code(byHand({ product_name: "Pan", category_bracket: "Envasados", total_weight_grams: 5000, cost_per_kg: 1, final_retail_price_per_kg: 2 }))).toBe("INVALID_PAYLOAD");
    const made = await byHand(item);
    expect(await product(made.product_id)).toMatchObject({ sold_by: "unit", category: "Envasados", units_per_case: 6, is_active: false });
  });

  it("a product nobody has published can still be made the other kind by hand, with nothing left of the first", async () => {
    const [line] = await ingest(cases("Lechuga"));
    await db.query("delete from public.invoice_lines where id = $1", [line.invoice_line_id]);
    await db.query("update public.products set min_units = 4 where id = $1", [line.product_id]);
    await byHand({ product_name: "Lechuga", category_bracket: "Hortaliza", total_weight_grams: 5000, cost_per_kg: 1, final_retail_price_per_kg: 2 });
    expect(await product(line.product_id)).toMatchObject({ sold_by: "weight", category: "Hortaliza", units_per_case: null, min_units: null });
    expect((await publish({ invoice_line_id: await value(db, "(select id from public.invoice_lines)"), final_retail_price_per_kg: 2 })).skipped).toEqual([]);
  });
});

describe("offer and minimum with the goods (DB48, DB49)", () => {
  it("an invoice line brings them; left out they stay; null takes them away", async () => {
    const id = await cola({ min_units: 6 });
    expect(await product(id)).toMatchObject({ price: 1.5, offer_units: 2, offer_price: 2.8, min_units: 6, units_per_case: 12, iva: 21 });
    const next = async (o: object) => {
      const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
      const [line] = await ingest(cases(name));
      await publish(PublishUnitItemSchema.parse({ invoice_line_id: line.invoice_line_id, markup_percent: 35, is_promo: false, final_unit_price: 1.6, ...o }));
      return product(id);
    };
    expect(await next({})).toMatchObject({ price: 1.6, offer_units: 2, offer_price: 2.8, min_units: 6 });
    expect(await next({ offer_units: 3, offer_price: 4 })).toMatchObject({ offer_units: 3, offer_price: 4, min_units: 6 });
    expect(await next({ offer_units: null, offer_price: null, min_units: null })).toMatchObject({ offer_units: null, offer_price: null, min_units: null });
    // Every price that was in force, with its offer, and nothing for a publication that changed none.
    expect(await rows(db, "select unit_price::float8 as p, offer_units as n, offer_price::float8 as x from public.product_prices where product_id = $1 order by id", [id])).toEqual([
      { p: 1.5, n: 2, x: 2.8 }, { p: 1.6, n: 2, x: 2.8 }, { p: 1.6, n: 3, x: 4 }, { p: 1.6, n: null, x: null },
    ]);
  });

  it("2 por 2,70 and a new price of 1,35 save nothing: the offer ends; at 1,36 it stays", async () => {
    for (const [price, left] of [[1.35, null], [1.36, 2]] as const) {
      const id = await cola({ offer_price: 2.7 });
      const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
      const [line] = await ingest(cases(name));
      await publish({ invoice_line_id: line.invoice_line_id, final_unit_price: price });
      expect(await product(id)).toMatchObject({ price, offer_units: left });
    }
  });

  it("refuses an offer dearer than single units before anything is published, half an offer, and either for weighed goods", async () => {
    const [drink, pear] = await ingest(cases("Zumo"), kilos("Pera"));
    const item = { invoice_line_id: drink.invoice_line_id, final_unit_price: 1.5 };
    const weighed = { invoice_line_id: pear.invoice_line_id, final_retail_price_per_kg: 2 };
    expect(await code(publish(weighed, { ...item, offer_units: 2, offer_price: 3.1 }))).toBe("OFFER_DEARER");
    for (const wrong of [{ ...item, offer_units: 2 }, { ...item, offer_units: 2, offer_price: null }, { ...item, offer_units: 1, offer_price: 1 }, { ...weighed, offer_units: 2, offer_price: 3 }, { ...weighed, min_units: 3 }, { ...item, min_units: -1 }]) {
      expect([wrong, await code(publish(wrong))]).toEqual([wrong, "INVALID_PAYLOAD"]);
    }
    expect(await value(db, "(select count(*)::int from public.invoice_lines where status = 'published')")).toBe(0);
    // One that saves nothing is none.
    await publish({ ...item, offer_units: 2, offer_price: 3 });
    expect(await product(drink.product_id)).toMatchObject({ price: 1.5, offer_units: null });
  });

  it("two lines of one product: the newest sets the price, and the offer is the last one anybody spoke of", async () => {
    const [first, second] = await ingest(cases("Agua"), cases("Agua", { line_amount: 40 }));
    await publish({ invoice_line_id: first.invoice_line_id, final_unit_price: 1.4, offer_units: 2, offer_price: 2.6, min_units: 12 }, { invoice_line_id: second.invoice_line_id, final_unit_price: 1.5 });
    expect(await product(first.product_id)).toMatchObject({ price: 1.5, offer_units: 2, offer_price: 2.6, min_units: 12 });
  });

  it("by hand the offer waits on the line for its price: the shops go on selling as before until then", async () => {
    const id = await cola();
    const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
    const input = ManualUnitItemInputSchema.parse({
      sold_by: "unit", product_name: name, units_per_case: 6, cost_per_case: 10, crates_by_shop: { 1: 1, 2: 2, 3: 0 }, markup_percent: 35, final_unit_price: 3, is_promo: false, supplier_name: null, offer_units: 2, offer_price: 5.5, min_units: 9,
    });
    const made = await byHand(input);
    expect(await product(id)).toMatchObject({ price: 1.5, offer_units: 2, offer_price: 2.8, units_per_case: 12, min_units: 9 });
    // 10.00 € for 6: the cost of the case is kept, so another case size later still gives the right cost.
    expect(await draft(made.invoice_line_id)).toMatchObject({ amount: 30, unit_cost: 1.6667, units_per_case: 6 });
    await publish({ invoice_line_id: made.invoice_line_id, final_unit_price: 3, units_per_case: 5 });
    expect([await product(id), (await draft(made.invoice_line_id)).unit_cost]).toMatchObject([{ price: 3, offer_units: 2, offer_price: 5.5 }, 2]);
    expect(await code(byHand({ ...input, offer_price: 6.01 }))).toBe("OFFER_DEARER");
    expect(await code(byHand({ ...input, cost_per_unit: 1 }))).toBe("INVALID_PAYLOAD");
  });

  it("a price changed on its own ends an offer that would save nothing or be dearer, unless he types the offer with it", async () => {
    for (const price of [1.4, 1.35]) {
      const id = await cola();
      const said = await value<{ unit_price: number; offer_units: number | null; source: string }>(db, "public.set_product_price($1, $2::jsonb)", [id, JSON.stringify({ unit_price: price })]);
      expect([said, await product(id)]).toMatchObject([{ unit_price: price, offer_units: null, source: "direct" }, { price, offer_units: null, offer_price: null }]);
    }
    const id = await cola();
    await setPrice(id, { unit_price: 1.41 });
    expect(await product(id)).toMatchObject({ price: 1.41, offer_units: 2, offer_price: 2.8 });
    expect(await code(setPrice(id, { unit_price: 1.35, offer: { units: 2, price: 2.8 } }))).toBe("OFFER_DEARER");
    expect(await product(id)).toMatchObject({ price: 1.41, offer_units: 2 });
    await setPrice(id, { unit_price: 1.35, offer: { units: 2, price: 2.5 } });
    await setPrice(id, { is_promo: true });
    expect(await product(id)).toMatchObject({ price: 1.35, offer_units: 2, offer_price: 2.5 });
  });

  it("the minimum alone: only for goods by unit, and nothing of the price or the stock changes", async () => {
    const id = await cola();
    const set = (which: string, n: number | null) => db.query("select public.set_min_units($1, $2)", [which, n]);
    const before = await rows(db, "select * from public.product_prices");
    await set(id, 6);
    expect(await product(id)).toMatchObject({ min_units: 6, price: 1.5, offer_units: 2 });
    expect(PriceBookSchema.parse(await value(db, "public.price_book()"))[0].min_units).toBe(6);
    const buying = BuyingInputsSchema.parse(await value(db, "public.buying_inputs($1)", [addDays(DAY, 1)]));
    expect(buying.products).toMatchObject([{ id, units_per_case: 12, min_units: 6 }]);
    await set(id, null);
    expect(await product(id)).toMatchObject({ min_units: null });
    expect(await rows(db, "select * from public.product_prices")).toEqual(before);
    await expectRpcError(set(await createProduct(db, { name: "Uva" }), 3), "INVALID_PAYLOAD");
    await expectRpcError(set(id, -1), "INVALID_PAYLOAD");
    await expectRpcError(set(randomUUID(), 3), "UNKNOWN_PRODUCT");
  });
});

describe("a draft that was read the wrong way (DB50)", () => {
  it("10 crates read as units become 60 kg for the same money, and back; published, it is what it is", async () => {
    const [line] = await ingest(cases("Lechuga", { crates_bought: 10, line_amount: 90, units_per_case: null, iva_percent: null }));
    const weight = await soldBy({ invoice_line_id: line.invoice_line_id, sold_by: "weight", total_weight_grams: 60_000, category_bracket: "Hortaliza" });
    expect(weight).toMatchObject({ sold_by: "weight", changed: [line.invoice_line_id] });
    // Greens are at 4 %: 1.50 x 1.045 x 1.35.
    expect(await draft(line.invoice_line_id)).toEqual({ sold_by: "weight", units_per_case: null, amount: null, unit_cost: null, grams: 60_000, kilo_cost: 1.5, unit_price: null, kilo_price: 2.12, iva: 4, review: false });
    expect(await product(line.product_id)).toMatchObject({ sold_by: "weight", category: "Hortaliza" });
    // A retry after a lost answer changes nothing.
    expect((await soldBy({ invoice_line_id: line.invoice_line_id, sold_by: "weight", total_weight_grams: 60_000 })).changed).toEqual([]);
    await soldBy({ invoice_line_id: line.invoice_line_id, sold_by: "unit", units_per_case: 12 });
    // The 4 % was the greens' own: packaged, somebody has to say it.
    expect(await draft(line.invoice_line_id)).toMatchObject({ sold_by: "unit", units_per_case: 12, amount: 90, unit_cost: 0.75, iva: null, unit_price: null, review: false });
    expect((await publish({ invoice_line_id: line.invoice_line_id, final_unit_price: 1 })).skipped).toMatchObject([{ reason: "IVA_MISSING" }]);
    await publish({ invoice_line_id: line.invoice_line_id, final_unit_price: 1, iva_percent: 4 });
    expect(await code(soldBy({ invoice_line_id: line.invoice_line_id, sold_by: "weight", total_weight_grams: 60_000 }))).toBe("PRODUCT_UNIT_FIXED");
    expect(await code(soldBy({ invoice_line_id: line.invoice_line_id, sold_by: "unit", units_per_case: 6 }))).toBe("INVOICE_LINE_PUBLISHED");
  });

  it("the other drafts of that product go with it and ask for what nobody has said: else neither could ever be put right", async () => {
    const [a] = await ingest(kilos("Cola 2 L", { category_bracket: "Otros", iva_percent: 21, iva_printed: 21 }));
    const [b] = await ingest(kilos("Cola 2 L", { category_bracket: "Otros", iva_percent: null, total_weight_grams: 30_000 }));
    const res = await soldBy({ invoice_line_id: b.invoice_line_id, sold_by: "unit", units_per_case: 6 });
    expect([...res.changed].sort()).toEqual([a.invoice_line_id, b.invoice_line_id].sort());
    expect(await draft(b.invoice_line_id)).toMatchObject({ units_per_case: 6, amount: 30, unit_cost: 2.5, review: false });
    // A rate that was printed stays with its line.
    expect(await draft(a.invoice_line_id)).toMatchObject({ units_per_case: null, amount: 20, unit_cost: null, iva: 21, review: true });
    await soldBy({ invoice_line_id: a.invoice_line_id, sold_by: "unit", units_per_case: 5 });
    expect(await draft(a.invoice_line_id)).toMatchObject({ units_per_case: 5, unit_cost: 2, review: false });
    await soldBy({ invoice_line_id: a.invoice_line_id, sold_by: "weight", total_weight_grams: 10_000 });
    expect(await draft(b.invoice_line_id)).toMatchObject({ sold_by: "weight", grams: 10_000, kilo_cost: 3, review: true });
    expect(await product(a.product_id)).toMatchObject({ sold_by: "weight", category: "Otros" });
  });

  it("refuses what cannot be: no weight, fewer grams than crates, a case for kilos, a kilo dearer than a price can be", async () => {
    const [line] = await ingest(cases("Té", { crates_bought: 1, line_amount: 5000 }));
    const call = (...args: unknown[]) => code(value(db, "public.set_draft_sold_by($1, $2, $3, $4)", [line.invoice_line_id, ...args]));
    expect([await call("weight", null, null), await call("weight", 12, 5000), await call("kilo", null, 5000), await call("unit", 0, null), await call("weight", null, 4000)]).toEqual(Array(5).fill("INVALID_PAYLOAD"));
    expect(await call("weight", null, 50)).toBe("INVALID_PAYLOAD");
    expect(await draft(line.invoice_line_id)).toMatchObject({ sold_by: "unit", amount: 5000 });
    await expectRpcError(value(db, "public.set_draft_sold_by($1, 'unit', 12)", [randomUUID()]), "INVOICE_LINE_NOT_FOUND");
  });

  it("crates already left in a shop stay, and reach the stock in the new way", async () => {
    const [line] = await ingest(kilos("Zumo", { category_bracket: "Otros", iva_percent: 10, iva_printed: 10 }));
    await unload(db, line.invoice_line_id, 2, 2);
    await soldBy({ invoice_line_id: line.invoice_line_id, sold_by: "unit", units_per_case: 8 });
    await publish({ invoice_line_id: line.invoice_line_id, final_unit_price: 2 });
    expect(await rows(db, "select shop_id, units::int as units, grams from public.stock_levels")).toEqual([{ shop_id: 2, units: 16, grams: null }]);
  });
});

describe("the price a ticket is held against (M8, DB51)", () => {
  const sell = async (at: string, item: object, shop = 1) => {
    const { sale_id, total_amount } = await recordSale(db, { shopId: shop, soldAt: await madridInstant(db, DAY, at), items: [item as never] });
    return [total_amount, await value(db, "(select list_line_total::float8 from public.sale_items where sale_id = $1)", [sale_id])];
  };
  const clock = async (at: string) => setNow(db, await madridInstant(db, DAY, at));
  const OFFER = { offer_units: 2, offer_price: 2.8 };

  it("is the one in force when it was sold, however late it comes and whoever changed it since", async () => {
    const id = await cola();
    const three = { product_id: id, units_sold: 3, unit_price: 1.5, ...OFFER };
    await clock("11:00");
    await setPrice(id, { offer: { units: 2, price: 2.5 } });
    await clock("12:00");
    // Sold before the change, then after it by a tablet that had not heard of it: 0.30 more than the list.
    expect([await sell("10:30", three), await sell("11:30", three)]).toEqual([[4.3, 4.3], [4.3, 4]]);
    // A new price published with a delivery counts from then on as well.
    const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
    const [line] = await ingest(cases(name));
    await publish({ invoice_line_id: line.invoice_line_id, final_unit_price: 1.2 });
    await clock("13:00");
    expect([await sell("10:30", three), await sell("12:30", three), await sell("12:30", { product_id: id, units_sold: 2, unit_price: 1.2 })]).toEqual([[4.3, 4.3], [4.3, 3.6], [2.4, 2.4]]);
    // The offer ended with that price: 2 for 2.50 would have been dearer.
    expect(await product(id)).toMatchObject({ offer_units: null });
  });

  it("with «Ofertas» off then, is without the offer: two colas at 3,00 € are no difference", async () => {
    const id = await cola();
    await clock("11:00");
    await db.query(`select public.set_feature_settings('[{"key": "offers", "shop_id": null, "enabled": false}]', 0, 'owner')`);
    await clock("12:00");
    expect([await sell("10:30", { product_id: id, units_sold: 2, unit_price: 1.5, ...OFFER }), await sell("11:30", { product_id: id, units_sold: 2, unit_price: 1.5 })]).toEqual([[2.8, 2.8], [3, 3]]);
    expect(await value(db, "(public.day_close($1) -> 'other_price_differences')", [DAY])).toEqual([]);
  });

  it("a ticket that says nothing of the offer is charged as it was, and shows what it was too much", async () => {
    const id = await cola();
    await clock("11:00");
    expect(await sell("10:30", { product_id: id, units_sold: 2, unit_price: 1.5 })).toEqual([3, 2.8]);
    expect(await value(db, "(public.day_close($1) -> 'other_price_differences')", [DAY])).toMatchObject([{ source: "till", product_id: id, units: 2, amount: 3, list_amount: 2.8, difference: 0.2, old_prices: null }]);
  });

  it("before its first price there is nothing to compare with", async () => {
    const id = await cola();
    expect(await sell("09:30", { product_id: id, units_sold: 1, unit_price: 1.5 })).toEqual([1.5, null]);
  });

  it("a weighed ticket is held against what it always was", async () => {
    const [line] = await ingest(kilos("Tomate"));
    await publish({ invoice_line_id: line.invoice_line_id, final_retail_price_per_kg: 2 });
    await clock("11:00");
    const [next] = await ingest(kilos("Tomate"));
    await publish({ invoice_line_id: next.invoice_line_id, final_retail_price_per_kg: 3 });
    await clock("12:00");
    const { sale_id } = await recordSale(db, { shopId: 1, soldAt: await madridInstant(db, DAY, "10:30"), items: [{ product_id: line.product_id, grams_sold: 1000, price_per_kg: 2 }] });
    expect(await value(db, "(select list_price_per_kg::float8 from public.sale_items where sale_id = $1)", [sale_id])).toBe(3);
  });
});

describe("whether they are used (DB56)", () => {
  const choose = async (key: string, shop: number | null, enabled: boolean | null) =>
    db.query("select public.set_feature_settings($1::jsonb, coalesce((select max(id) from public.feature_setting_changes), 0)::int, 'owner')", [JSON.stringify([{ key, shop_id: shop, enabled }])]);
  const state = async () => {
    const overrides = await loadFeatureOverrides(supabaseOver(db));
    const [sql, since] = [await value(db, "private.packaged_goods_on(now())"), await value<string | null>(db, "to_char(private.packaged_goods_since() at time zone 'Europe/Madrid', 'DD HH24')")];
    expect(sql).toBe(switchValue(overrides, "packaged_goods", null));
    return [sql, since];
  };

  it("off where every till is off, on with one, and what he chooses holds", async () => {
    await cola();
    await db.exec("delete from public.feature_settings; delete from public.feature_setting_changes");
    expect(await state()).toEqual([false, null]);
    await setNow(db, await madridInstant(db, DAY, "11:00"));
    await choose("till", 2, true);
    await setNow(db, await madridInstant(db, DAY, "12:00"));
    await choose("till", 1, true);
    expect(await state()).toEqual([true, "29 11"]);
    await setNow(db, await madridInstant(db, DAY, "13:00"));
    await choose("till", 2, false);
    expect(await state()).toEqual([true, "29 11"]);
    await choose("till", 1, false);
    expect(await state()).toEqual([false, null]);
    await setNow(db, await madridInstant(db, DAY, "14:00"));
    await choose("packaged_goods", null, true);
    // Since the first time they were on.
    expect(await state()).toEqual([true, "29 11"]);
    await choose("packaged_goods", null, false);
    await choose("till", 1, true);
    expect(await state()).toEqual([false, null]);
  });

  it("the list of prices for the scale began once: a minute with both tills off, or the switch, does not begin it again (decision 90)", async () => {
    const id = await cola();
    const list = async () => {
      const [shop] = await value<{ shop_id: number; prices: { product_id: string; since: string }[]; overdue: boolean }[]>(db, "public.scale_price_status()");
      return [shop.prices.filter((p) => p.product_id === id).map((p) => p.since), shop.overdue];
    };
    await setNow(db, await madridInstant(db, addDays(DAY, 3), "10:00"));
    const before = await list();
    expect([(before[0] as string[]).length, before[1]]).toEqual([1, true]);
    for (const shop of [1, 2]) await choose("till", shop, false);
    expect((await list())[0]).toEqual([]);
    await setNow(db, await madridInstant(db, addDays(DAY, 3), "10:01"));
    for (const shop of [1, 2]) await choose("till", shop, true);
    expect(await list()).toEqual(before);
    await choose("packaged_goods", null, false);
    await setNow(db, await madridInstant(db, addDays(DAY, 3), "10:05"));
    await choose("packaged_goods", null, true);
    expect(await list()).toEqual(before);
  });

  it("while they are off no list of a tablet has one", async () => {
    const id = await cola();
    const lists = async () => {
      const { closing } = await value<{ closing: { count_candidates: string[]; prices: { product_id: string }[] } }>(db, "public.till_snapshot(3::smallint)");
      const one = await value<{ closing: { count_candidates: string[] } }>(db, "public.till_snapshot(1::smallint)");
      return [one.closing.count_candidates, closing.prices.map((p) => p.product_id)];
    };
    expect(await lists()).toEqual([[id], [id]]);
    await choose("packaged_goods", null, false);
    expect(await lists()).toEqual([[], []]);
  });
});

describe("units sold per day (DB57)", () => {
  const units = async (market: string) => {
    const b = BuyingInputsSchema.parse(await value(db, "public.buying_inputs($1)", [market]));
    return { sold: b.units_days.map((u) => [u.shop_id, u.day.slice(5), u.units]), known: (shop: number, day: string) => b.detail_days.some((d) => d.shop_id === shop && d.day === day) };
  };
  const at = async (day: string, time: string) => setNow(db, await madridInstant(db, day, time));

  it("3 on the 22nd and 5 on the 23rd, one of them arriving the day after; the same all night; a total alone says nothing", async () => {
    await at("2026-12-20", "09:00");
    const id = await cola();
    const item = (n: number) => [{ product_id: id, units_sold: n, unit_price: 1.5, offer_units: 2, offer_price: 2.8 }];
    await at("2026-12-22", "12:00");
    await recordSale(db, { shopId: 1, items: item(3) });
    await at("2026-12-22", "21:00");
    await submitEntry(db, "scale_sales", 3, "2026-12-22", { day_from: "2026-12-22", scales: [{ scale_no: 1, printed_total: 300, was_reset: true }] });
    await at("2026-12-23", "12:00");
    await recordSale(db, { shopId: 1, items: item(4) });
    await at("2026-12-24", "10:00");
    await recordSale(db, { shopId: 1, items: item(1), soldAt: await madridInstant(db, "2026-12-23", "20:30") });
    const answers = [];
    for (const [day, time] of [["2026-12-28", "21:50"], ["2026-12-29", "04:30"], ["2026-12-29", "05:10"]] as const) {
      await at(day, time);
      const { sold, known } = await units("2026-12-29");
      answers.push([sold, known(1, "2026-12-22"), known(3, "2026-12-22")]);
    }
    expect(answers).toEqual(Array(3).fill([[[1, "12-22", 3], [1, "12-23", 5]], true, false]));
  });

  it("counts Madrid days across the change of the clocks and of the year, 15 back and none before a restart", async () => {
    await at("2027-03-10", "09:00");
    const id = await cola();
    for (const [day, time] of [["2027-03-27", "23:30"], ["2027-03-28", "00:30"], ["2027-03-28", "23:30"]] as const) {
      await at(day, time);
      await recordSale(db, { shopId: 1, items: [{ product_id: id, units_sold: 1, unit_price: 1.5 }] });
    }
    await at("2027-03-29", "10:00");
    expect((await units("2027-03-30")).sold).toEqual([[1, "03-27", 1], [1, "03-28", 2]]);
    expect((await units("2027-04-12")).sold).toEqual([[1, "03-28", 2]]);
    await value(db, "public.restart_shop_stock(1::smallint)");
    expect((await units("2027-03-30")).sold).toEqual([]);

    await at("2027-12-31", "13:00");
    await recordSale(db, { shopId: 1, items: [{ product_id: id, units_sold: 7, unit_price: 1.5 }] });
    await at("2028-01-03", "10:00");
    expect((await units("2028-01-04")).sold).toEqual([[1, "12-31", 7]]);
  });
});
