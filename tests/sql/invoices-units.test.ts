import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { applyMarkup, trueCostPerKg } from "@/lib/money";
import { PriceBookSchema } from "@/lib/price-book";
import { createTestDb, recordSale, rows, setNow, setTills, unload as unloadLine, value } from "./helpers";

/** Migration 20261229000400: IVA per line, goods by the case, leftover crates, prices changed without an invoice. */
let db: PGlite;
beforeEach(async () => {
  db = await createTestDb();
  return () => db.close();
});

interface Line { invoice_line_id: string; product_id: string; needs_review?: boolean }
const ingest = async (lines: object[], n = "1", supplier_name = "Frutas Demo") =>
  (await value<{ lines: Line[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [
    JSON.stringify({ supplier_name, invoice_number: n, invoice_date: "2026-12-28", lines }),
  ])).lines;
const weighed = (name: string, o: object = {}) => ({ normalized_product_name: name, category_bracket: "Hortaliza", crates_bought: 2, total_weight_grams: 20_000, cost_per_kg: 1, final_retail_price_per_kg: 1.41, ...o });
const cases = (name: string, o: object = {}) => ({ normalized_product_name: name, category_bracket: "Envasados", crates_bought: 3, line_amount: 36, ...o });
const publish = (items: object[]) => value<{ published: unknown[]; skipped: { reason: string }[] }>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify(items.map((i) => ({ markup_percent: 35, is_promo: false, ...i })))]);
const unload = (line: string, shop: number, crates: number) => unloadLine(db, line, shop, crates);
const product = async (id: string) => (await rows<Record<string, unknown>>(db, "select sold_by, iva_percent, units_per_case, unit_price::float8 as unit_price, current_retail_price_per_kg::float8 as kg, offer_units, offer_price::float8 as offer_price, is_active from public.products where id = $1", [id]))[0];
const rates = async (lines: Line[]) => {
  const got = await rows<{ id: string; iva: number | null; printed: number | null }>(db, "select id, iva_percent as iva, iva_printed::float8 as printed from public.invoice_lines");
  return lines.map((l) => got.find((r) => r.id === l.invoice_line_id)!);
};
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e: { message: string }) => e.message);

describe("IVA per line", () => {
  it("costs 1.045, 1.114 and 1.262 with tax, the same as TypeScript at 4 %", async () => {
    const got = await rows<{ iva: number; cost: number }>(db, "select v as iva, private.true_cost(1.00, v::smallint)::float8 as cost from unnest(array[4, 10, 21]) v");
    expect(got.map((r) => r.cost)).toEqual([1.045, 1.114, 1.262]);
    expect([got[0].cost, applyMarkup(1, 35)]).toEqual([trueCostPerKg(1), 1.41]);
    // 35 % markup at 1.41, 1.50 and 1.70.
    expect(got.map((r) => Math.round(r.cost * 1.35 * 100) / 100)).toEqual([1.41, 1.5, 1.7]);
  });

  it("keeps the product's rate until a line with another one is published, and says apart what the paper printed", async () => {
    const first = await ingest([weighed("Tomate", { iva_printed: 5 }), weighed("Nuez pelada", { category_bracket: "Frutos Secos" }), cases("Cola 2 L", { units_per_case: 12, iva_percent: 21, iva_printed: 21, final_unit_price: 1.5 })]);
    // A doubtful rate is no "Revisar": that flag would stay after he has answered.
    expect(first.map((l) => l.needs_review)).toEqual([false, false, false]);
    expect((await rates(first)).map((l) => [l.iva, l.printed])).toEqual([[4, 5], [4, null], [21, 21]]);
    await publish([{ invoice_line_id: first[0].invoice_line_id, final_retail_price_per_kg: 1.41 }]);
    await unload(first[0].invoice_line_id, 1, 2);
    await recordSale(db, { shopId: 1, items: [{ product_id: first[0].product_id, grams_sold: 1000, price_per_kg: 1.41 }] });
    // The next invoice prints 10 %: once published the product has it; last week's sale keeps its cost.
    const second = await ingest([weighed("Tomate", { iva_percent: 10, iva_printed: 10 })], "2");
    expect(await product(first[0].product_id)).toMatchObject({ iva_percent: 4 });
    await publish([{ invoice_line_id: second[0].invoice_line_id, final_retail_price_per_kg: 1.5 }]);
    expect(await product(first[0].product_id)).toMatchObject({ iva_percent: 10, kg: 1.5 });
    expect(await value(db, "(select cost_per_kg_snapshot::float8 from public.sale_items)")).toBe(1.045);
    await recordSale(db, { shopId: 1, items: [{ product_id: first[0].product_id, grams_sold: 1000, price_per_kg: 1.5 }] });
    expect(await value(db, "(select cost_per_kg_snapshot::float8 from public.sale_items order by created_at desc, id desc limit 1)")).toBe(1.114);
  });

  it("never guesses the rate of a new product that is not fruit or greens, and does not publish it without one", async () => {
    const asked = { iva_percent: null };
    const lines = () => [weighed("Tomate", asked), weighed("Almendra tostada", { category_bracket: "Frutos Secos", ...asked }), cases("Cola 2 L", { units_per_case: 12, ...asked })];
    const morning = await ingest(lines());
    // The same goods again before the first are published: still nobody has said.
    const again = await ingest(lines(), "2");
    expect((await rates([...morning, ...again])).map((l) => l.iva)).toEqual([4, null, null, 4, null, null]);
    const items = [{ invoice_line_id: morning[0].invoice_line_id, final_retail_price_per_kg: 1.41 }, { invoice_line_id: morning[1].invoice_line_id, final_retail_price_per_kg: 12.59 }, { invoice_line_id: morning[2].invoice_line_id, final_unit_price: 1.7 }];
    const tried = await publish(items);
    expect([tried.published.length, tried.skipped.map((s) => s.reason)]).toEqual([1, ["IVA_MISSING", "IVA_MISSING"]]);
    const book = PriceBookSchema.parse(await value(db, "public.price_book()"));
    expect(book.map((r) => [r.name, r.is_active, r.iva_percent])).toEqual([["Almendra tostada", false, null], ["Cola 2 L", false, null], ["Tomate", true, 4]]);
    // He says 10 and 21: published, and the products keep it. The next invoice asks nothing.
    expect((await publish([{ ...items[1], iva_percent: 10 }, { ...items[2], iva_percent: 21 }])).skipped).toEqual([]);
    expect((await rates(await ingest(lines(), "3"))).map((l) => l.iva)).toEqual([4, 10, 21]);
  });

  it("asks nothing of a screen that knows nothing of rates: it leaves the key out, and everything publishes as always", async () => {
    const lines = await ingest([weighed("Nuez pelada", { category_bracket: "Frutos Secos" })]);
    const byHand = async (o: object) =>
      (await value<Line>(db, "public.create_manual_item($1::jsonb)", [JSON.stringify({ product_name: "Miel", category_bracket: "Otros", total_weight_grams: 5000, cost_per_kg: 4, final_retail_price_per_kg: 6, markup_percent: 35, is_promo: false, crates_by_shop: { 1: 1 }, ...o })]));
    // Published once at 21 %: a form that does not ask keeps it.
    const [honey] = await ingest([weighed("Licor", { category_bracket: "Otros", iva_percent: 21 })], "2");
    await publish([{ invoice_line_id: honey.invoice_line_id, final_retail_price_per_kg: 9 }]);
    expect((await rates([await byHand({ product_name: "Licor" })])).map((l) => l.iva)).toEqual([21]);
    const [old, asked] = [await byHand({}), await byHand({ iva_percent: null })];
    expect((await rates([lines[0], old, asked])).map((l) => l.iva)).toEqual([4, 4, null]);
    expect((await publish([{ invoice_line_id: lines[0].invoice_line_id, final_retail_price_per_kg: 9 }, { invoice_line_id: old.invoice_line_id, final_retail_price_per_kg: 6 }])).skipped).toEqual([]);
  });

  it("freezes the rate and the cost of a published line, as the baseline freezes its weight", async () => {
    const [line] = await ingest([cases("Cola 2 L", { units_per_case: 12, iva_percent: 21 })]);
    await publish([{ invoice_line_id: line.invoice_line_id, final_unit_price: 1.7 }]);
    for (const change of ["iva_percent = 4", "cost_per_unit = 2", "units_per_case = 6", "line_amount = 1", "sold_by = 'weight'"]) {
      expect([change, await code(db.query(`update public.invoice_lines set ${change} where id = $1`, [line.invoice_line_id]))]).toEqual([change, "INVOICE_LINE_PUBLISHED"]);
    }
    // What may still change does: a crate unloaded, a leftover closed.
    await unload(line.invoice_line_id, 1, 1);
    await db.query("select public.close_leftover_line($1, 'not_arrived')", [line.invoice_line_id]);
  });
});

describe("goods by the case", () => {
  it("never publishes a line without a case size, then posts whole cases and stores the cost of one unit", async () => {
    const [line] = await ingest([cases("Judías 400 g", { iva_percent: 10 })]);
    expect(line.needs_review).toBe(true);
    await unload(line.invoice_line_id, 1, 1);
    await unload(line.invoice_line_id, 2, 2);
    const price = { invoice_line_id: line.invoice_line_id, final_unit_price: 1.5 };
    expect((await publish([price])).skipped).toEqual([{ invoice_line_id: line.invoice_line_id, reason: "CASE_SIZE_MISSING" }]);
    expect((await publish([{ ...price, units_per_case: 12 }])).skipped).toEqual([]);
    expect(await product(line.product_id)).toMatchObject({ sold_by: "unit", units_per_case: 12, unit_price: 1.5, kg: 0, iva_percent: 10, is_active: true });
    expect(await rows(db, "select shop_id, units::int as units, grams from public.stock_levels order by shop_id")).toEqual([{ shop_id: 1, units: 12, grams: null }, { shop_id: 2, units: 24, grams: null }]);
    // 36 € / 36 units = 1.00; with 10 + 1.4 % = 1.114.
    const sale = await recordSale(db, { shopId: 1, items: [{ product_id: line.product_id, units_sold: 1, unit_price: 1.5 }] });
    expect(await value(db, "(select cost_per_unit_snapshot::float8 from public.sale_items where sale_id = $1)", [sale.sale_id])).toBe(1.114);
    // The kilo price never fits a unit line, and it can never become a weighed product again.
    expect(await code(publish([{ invoice_line_id: (await ingest([cases("Judías 400 g")], "2"))[0].invoice_line_id, final_retail_price_per_kg: 1 }]))).toBe("INVALID_PAYLOAD");
    expect(await code(db.query("update public.products set sold_by = 'weight', units_per_case = null, unit_price = null where id = $1", [line.product_id]))).toBe("PRODUCT_UNIT_FIXED");
  });

  it("settles a line that contradicts the product, always flagged: the product's own way of selling wins", async () => {
    const [kg, unit] = await ingest([weighed("Pera"), cases("Cola 2 L", { units_per_case: 12, final_unit_price: 1.5 })]);
    await publish([{ invoice_line_id: kg.invoice_line_id, final_retail_price_per_kg: 2 }, { invoice_line_id: unit.invoice_line_id, final_unit_price: 1.5 }]);
    const again = await ingest([cases("Pera", { line_amount: 30 }), weighed("Cola 2 L", { category_bracket: "Envasados" })], "2");
    expect(again.map((l) => l.needs_review)).toEqual([true, true]);
    expect(await rows(db, "select sold_by, total_weight_grams::int as grams, cost_per_kg::float8 as kg, units_per_case, line_amount::float8 as amount from public.invoice_lines where id = any($1) order by created_at", [again.map((l) => l.invoice_line_id)])).toEqual([
      { sold_by: "weight", grams: 30_000, kg: 1, units_per_case: null, amount: null },
      { sold_by: "unit", grams: null, kg: null, units_per_case: 12, amount: 20 },
    ]);
  });

  it("takes goods by hand, by the case", async () => {
    const res = await value<{ invoice_line_id: string; product_id: string }>(db, "public.create_manual_item($1::jsonb)", [
      JSON.stringify({ product_name: "Zacuscă 300 g", category_bracket: "Envasados", sold_by: "unit", units_per_case: 6, cost_per_unit: 1.9, final_unit_price: 3, iva_percent: 10, markup_percent: 35, is_promo: false, crates_by_shop: { 1: 1, 3: 2 } }),
    ]);
    await publish([{ invoice_line_id: res.invoice_line_id, final_unit_price: 3 }]);
    expect(await rows(db, "select shop_id, units::int as units from public.stock_levels order by shop_id")).toEqual([{ shop_id: 1, units: 6 }, { shop_id: 3, units: 12 }]);
    expect(await product(res.product_id)).toMatchObject({ iva_percent: 10, unit_price: 3 });
  });

  describe("one product by the kilo and by the case", () => {
    const byHand = (o: object) =>
      value<Line>(db, "public.create_manual_item($1::jsonb)", [JSON.stringify({ product_name: "Cola", category_bracket: "Envasados", iva_percent: 21, markup_percent: 35, is_promo: false, ...o })]);
    const KILO = { category_bracket: "Otros", total_weight_grams: 10_000, cost_per_kg: 1, final_retail_price_per_kg: 2, crates_by_shop: { 1: 1 } };
    const CASE = { sold_by: "unit", units_per_case: 12, cost_per_unit: 1, final_unit_price: 1.5, crates_by_shop: { 2: 1 } };

    it("by hand it keeps the way of the draft that is waiting for its price, and nothing is left of the refused one", async () => {
      await byHand(KILO);
      await byHand({ ...CASE, product_name: "Zumo" });
      expect(await code(byHand(CASE))).toBe("PRODUCT_UNIT_IN_DRAFT");
      expect(await code(byHand({ ...KILO, product_name: "Zumo" }))).toBe("PRODUCT_UNIT_IN_DRAFT");
      expect(await rows(db, "select p.name, p.sold_by, l.sold_by as draft from public.invoice_lines l join public.products p on p.id = l.product_id order by p.name")).toEqual([
        { name: "Cola", sold_by: "weight", draft: "weight" },
        { name: "Zumo", sold_by: "unit", draft: "unit" },
      ]);
      await byHand(KILO); // the same way again
    });

    it("a draft of the other way is never published: its kilos in the stock would refuse every later sale by unit", async () => {
      const kilo = await byHand(KILO);
      // Two devices in the same second: neither saw the other's draft.
      await db.exec("set session_replication_role = replica");
      await db.query("update public.products set sold_by = 'unit', category_bracket = 'Envasados', current_retail_price_per_kg = 0 where id = $1", [kilo.product_id]);
      await db.exec("set session_replication_role = origin");
      const unit = await byHand(CASE);
      const res = await publish([{ invoice_line_id: kilo.invoice_line_id, final_retail_price_per_kg: 2 }, { invoice_line_id: unit.invoice_line_id, final_unit_price: 1.5 }]);
      expect([res.published.length, res.skipped]).toEqual([1, [{ invoice_line_id: kilo.invoice_line_id, reason: "UNIT_CHANGED" }]]);
      expect(await value(db, "(select status::text from public.invoice_lines where id = $1)", [kilo.invoice_line_id])).toBe("draft");
      await recordSale(db, { shopId: 1, items: [{ product_id: unit.product_id, units_sold: 1, unit_price: 1.5 }] });
      expect(await rows(db, "select shop_id, units::int as units, grams from public.stock_levels order by shop_id")).toEqual([{ shop_id: 1, units: -1, grams: null }, { shop_id: 2, units: 12, grams: null }]);
    });
  });
});

describe("leftovers and prices", () => {
  it("a leftover stays until closed, closing adds no stock, and it can be opened again", async () => {
    const [line] = await ingest([weighed("Kiwi", { crates_bought: 3, total_weight_grams: 30_000 })]);
    await unload(line.invoice_line_id, 1, 2);
    await publish([{ invoice_line_id: line.invoice_line_id, final_retail_price_per_kg: 2 }]);
    const ledger = () => value(db, "(select count(*)::int from public.inventory_ledger)");
    const listed = () => value(db, "(select count(*)::int from public.invoice_lines where status = 'published' and crates_left > 0 and leftover_closed_at is null)");
    const before = await ledger();
    expect(await listed()).toBe(1);
    expect(await value(db, "(select crates_left from public.invoice_lines)")).toBe(1);
    await db.query("select public.close_leftover_line($1, 'not_arrived')", [line.invoice_line_id]);
    expect([await listed(), await ledger()]).toEqual([0, before]);
    await db.query("select public.close_leftover_line($1, null)", [line.invoice_line_id]);
    expect(await listed()).toBe(1);
    expect(await code(db.query("select public.close_leftover_line($1, 'lost')", [line.invoice_line_id]))).toBe("INVALID_PAYLOAD");
  });

  it("all of them go and come back at once: goods that came and were never scanned; stock stays as it is", async () => {
    const lines = await ingest(Array.from({ length: 40 }, (_, i) => weighed(`Fruta ${i}`, { crates_bought: 3, total_weight_grams: 30_000 })));
    const [unloaded] = await ingest([weighed("Pera")], "2");
    for (const l of [lines[0], unloaded]) await unload(l.invoice_line_id, 1, 2);
    const ids = [...lines, unloaded].map((l) => l.invoice_line_id);
    await publish(ids.map((invoice_line_id) => ({ invoice_line_id, final_retail_price_per_kg: 2 })));
    const listed = () => value(db, "(select count(*)::int from public.invoice_lines where status = 'published' and crates_left > 0 and leftover_closed_at is null)");
    const stock = () => rows(db, "select * from public.stock_levels order by shop_id, product_id");
    const all = (reason: string | null) => value(db, "public.close_leftover_lines($1::uuid[], $2)", [ids, reason]);
    const before = await stock();
    expect(await listed()).toBe(40);
    // The one with every crate unloaded is passed over, and a second tap changes nothing.
    expect([await all("cleared"), await listed(), await all("cleared")]).toEqual([40, 0, 0]);
    expect([await all(null), await listed()]).toEqual([40, 40]);
    expect(await stock()).toEqual(before);
    expect(await code(all("lost"))).toBe("INVALID_PAYLOAD");
  });

  it("«Quitarlas todas» leaves alone what somebody had already closed, with its reason and its time", async () => {
    const lines = await ingest(["Kiwi", "Lima", "Mango"].map((name) => weighed(name)));
    const ids = lines.map((l) => l.invoice_line_id);
    await publish(ids.map((invoice_line_id) => ({ invoice_line_id, final_retail_price_per_kg: 2 })));
    const close = (which: string[], reason: string | null) => value(db, "public.close_leftover_lines($1::uuid[], $2)", [which, reason]);
    const closed = () => rows(db, "select leftover_closed_reason as reason, leftover_closed_at as at from public.invoice_lines order by array_position($1::uuid[], id)", [ids]);
    await close([ids[0]], "not_arrived");
    await close([ids[1]], "entry_error");
    const before = await closed();
    expect(await close(ids, "cleared")).toBe(1);
    expect(await closed()).toEqual([before[0], before[1], { reason: "cleared", at: expect.any(Date) }]);
    // One by one a reason can still be put right.
    expect(await close([ids[2]], "not_arrived")).toBe(1);
  });

  it("publishes against the price the screen saw: one changed since then leaves the line a draft", async () => {
    const lines = await ingest([weighed("Pera"), cases("Cola 2 L", { units_per_case: 12, iva_percent: 21 }), weighed("Uva")]);
    const [pear, cola, grape] = lines.map((l) => l.invoice_line_id);
    // New products have no price: null is what the screen saw.
    expect((await publish([{ invoice_line_id: pear, final_retail_price_per_kg: 2.39, price_was: null }, { invoice_line_id: cola, final_unit_price: 1.5, price_was: null }])).skipped).toEqual([]);

    const next = (await ingest([weighed("Pera"), cases("Cola 2 L"), weighed("Pera")], "2")).map((l) => l.invoice_line_id);
    const before = await rows(db, "select * from public.invoice_lines where id = any($1) order by id", [next]);
    const items = (was: { pear: number | null; cola: number | null }) => [
      { invoice_line_id: next[0], final_retail_price_per_kg: 2.39, price_was: was.pear },
      { invoice_line_id: next[1], final_unit_price: 1.5, price_was: was.cola },
      { invoice_line_id: next[2], final_retail_price_per_kg: 2.49, price_was: was.pear },
    ];
    // Changed on another device while this screen was open.
    await db.query("select public.set_product_price($1, '{\"price_per_kg\": 1.99}')", [lines[0].product_id]);
    await db.query("select public.set_product_price($1, '{\"unit_price\": 1.8}')", [lines[1].product_id]);
    for (const was of [{ pear: 2.39, cola: 1.5 }, { pear: null, cola: null }]) {
      const res = await publish(items(was));
      expect([res.published, res.skipped.map((s) => s.reason)]).toEqual([[], ["PRICE_CHANGED", "PRICE_CHANGED", "PRICE_CHANGED"]]);
    }
    expect(await rows(db, "select * from public.invoice_lines where id = any($1) order by id", [next])).toEqual(before);
    expect([await product(lines[0].product_id), await product(lines[1].product_id)]).toMatchObject([{ kg: 1.99 }, { unit_price: 1.8 }]);
    // Two lines of one product see the price from before both.
    expect((await publish(items({ pear: 1.99, cola: 1.8 }))).published).toHaveLength(3);
    // A screen that says nothing of it publishes as always.
    expect((await publish([{ invoice_line_id: grape, final_retail_price_per_kg: 3 }])).published).toHaveLength(1);
    expect(await code(publish([{ invoice_line_id: grape, final_retail_price_per_kg: 3, price_was: "2,39" }]))).toBe("INVALID_PAYLOAD");
  });

  it("a price changed directly touches no stock and keeps the old price with its time; an offer never turns dearer than single units", async () => {
    const [kg, unit] = await ingest([weighed("Pera"), cases("Cola 2 L", { units_per_case: 12 })]);
    await publish([{ invoice_line_id: kg.invoice_line_id, final_retail_price_per_kg: 23.9 }, { invoice_line_id: unit.invoice_line_id, final_unit_price: 1.5 }]);
    const set = (id: string, p: object) => db.query("select public.set_product_price($1, $2::jsonb)", [id, JSON.stringify(p)]);
    await set(kg.product_id, { price_per_kg: 2.39 });
    await set(unit.product_id, { offer: { units: 2, price: 2.8 } });
    expect(await code(set(unit.product_id, { offer: { units: 2, price: 3.1 } }))).toBe("OFFER_DEARER");
    expect(await code(set(kg.product_id, { unit_price: 2 }))).toBe("INVALID_PAYLOAD");
    expect(await rows(db, "select p.name, x.source, coalesce(x.price_per_kg, x.unit_price)::float8 as price, x.offer_units from public.product_prices x join public.products p on p.id = x.product_id where p.id = any($1) order by x.id", [[kg.product_id, unit.product_id]])).toEqual([
      { name: "Pera", source: "publish", price: 23.9, offer_units: null },
      { name: "Cola 2 L", source: "publish", price: 1.5, offer_units: null },
      { name: "Pera", source: "direct", price: 2.39, offer_units: null },
      { name: "Cola 2 L", source: "offer", price: 1.5, offer_units: 2 },
    ]);
    expect(await value(db, "(select count(*)::int from public.inventory_ledger)")).toBe(0);
    // Publishing 1.30 each would make "2 por 2.80" dearer than two single units: the offer ends.
    const [next] = await ingest([cases("Cola 2 L")], "2");
    await publish([{ invoice_line_id: next.invoice_line_id, final_unit_price: 1.3 }]);
    expect(await product(unit.product_id)).toMatchObject({ unit_price: 1.3, offer_units: null, offer_price: null });
  });

  it("takes the mark OFERTA off with the price that goes back up, or on its own", async () => {
    const [kg] = await ingest([weighed("Pera")]);
    await publish([{ invoice_line_id: kg.invoice_line_id, final_retail_price_per_kg: 1.2, is_promo: true }]);
    const promo = async (p: object) => {
      await db.query("select public.set_product_price($1, $2::jsonb)", [kg.product_id, JSON.stringify(p)]);
      return value(db, "(select is_promo from public.products where id = $1)", [kg.product_id]);
    };
    expect(await promo({ price_per_kg: 1.3 })).toBe(true); // nothing said of it
    expect(await promo({ price_per_kg: 1.99, is_promo: false })).toBe(false);
    expect(await promo({ is_promo: true })).toBe(true);
    expect(await code(promo({}))).toBe("INVALID_PAYLOAD");
  });

  it("reads prices, the one before and the last purchase in one book, newest line first whoever sold it", async () => {
    await db.close();
    db = await createTestDb({ clock: true });
    await setNow(db, "2026-12-21T08:00:00Z");
    const [first] = await ingest([weighed("Tomate", { cost_per_kg: 1.35 })]);
    await publish([{ invoice_line_id: first.invoice_line_id, final_retail_price_per_kg: 1.9 }]);
    await setNow(db, "2026-12-27T08:00:00Z");
    const [second] = await ingest([weighed("Tomate", { cost_per_kg: 1.59, iva_percent: 10 })], "2", "Huertas Ficticias");
    await publish([{ invoice_line_id: second.invoice_line_id, final_retail_price_per_kg: 2.39 }]);
    await ingest([weighed("Tomate", { cost_per_kg: 9 })], "3"); // a draft is no purchase yet
    await setNow(db, "2026-12-28T09:12:00Z");
    await db.query("select public.set_product_price($1, '{\"price_per_kg\": 1.99}')", [first.product_id]);
    await setNow(db, "2026-12-28T10:00:00Z");
    await db.query("select public.set_product_price($1, '{\"is_promo\": true}')", [first.product_id]);
    expect(PriceBookSchema.parse(await value(db, "public.price_book()"))).toMatchObject([
      {
        name: "Tomate", sold_by: "weight", is_active: true, is_promo: true, iva_percent: 10, price_per_kg: 1.99, unit_price: null, price_since: "2026-12-28T09:12:00+00:00",
        before: { price_per_kg: 2.39, unit_price: null },
        last_purchase: { invoice_line_id: second.invoice_line_id, cost_per_kg: 1.59, cost_per_unit: null, iva_percent: 10, supplier_name: "Huertas Ficticias", invoice_date: "2026-12-28" },
      },
    ]);
  });

  it("does not hold a price changed in the middle of the day against a ticket that waited for Wi-Fi", async () => {
    await db.close();
    db = await createTestDb({ clock: true });
    await setNow(db, "2026-12-28T08:00:00Z");
    await setTills(db, [1]);
    const [kg] = await ingest([weighed("Tomate")]);
    await publish([{ invoice_line_id: kg.invoice_line_id, final_retail_price_per_kg: 2.39 }]);
    const sell = async (soldAt: string, price: number) => {
      const { sale_id } = await recordSale(db, { shopId: 1, soldAt, items: [{ product_id: kg.product_id, grams_sold: 1000, price_per_kg: price }] });
      return value(db, "(select list_price_per_kg::float8 from public.sale_items where sale_id = $1)", [sale_id]);
    };
    await setNow(db, "2026-12-28T11:00:00Z");
    await db.query("select public.set_product_price($1, '{\"price_per_kg\": 1.99}')", [kg.product_id]);
    await setNow(db, "2026-12-28T12:00:00Z");
    expect(await sell("2026-12-28T10:00:00Z", 2.39)).toBe(2.39); // made before the change
    expect(await sell("2026-12-28T11:30:00Z", 2.39)).toBe(1.99); // a tablet that had not heard of it
    expect(await value(db, "(select coalesce(sum(lines), 0)::int from public.daily_price_mismatches('2026-12-28'))")).toBe(1);
    // A price published with a delivery counts from when the ticket arrives, as it always did.
    const [next] = await ingest([weighed("Tomate")], "2");
    await publish([{ invoice_line_id: next.invoice_line_id, final_retail_price_per_kg: 2.1 }]);
    expect(await sell("2026-12-28T10:00:00Z", 2.39)).toBe(2.1);
  });
});
