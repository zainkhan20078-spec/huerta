import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { applyMarkup, trueCostPerKg } from "@/lib/money";
import { createTestDb, recordSale, rows, unload as unloadLine, value } from "./helpers";

/** Migration 20261229000400: IVA per line, goods by the case, leftover crates, prices changed without an invoice. */
let db: PGlite;
beforeEach(async () => {
  db = await createTestDb();
  return () => db.close();
});

interface Line { invoice_line_id: string; product_id: string; needs_review?: boolean }
const ingest = async (lines: object[], n = "1") =>
  (await value<{ lines: Line[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [
    JSON.stringify({ supplier_name: "Frutas Demo", invoice_number: n, invoice_date: "2026-12-28", lines }),
  ])).lines;
const weighed = (name: string, o: object = {}) => ({ normalized_product_name: name, category_bracket: "Hortaliza", crates_bought: 2, total_weight_grams: 20_000, cost_per_kg: 1, final_retail_price_per_kg: 1.41, ...o });
const cases = (name: string, o: object = {}) => ({ normalized_product_name: name, category_bracket: "Envasados", crates_bought: 3, line_amount: 36, ...o });
const publish = (items: object[]) => value<{ published: unknown[]; skipped: { reason: string }[] }>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify(items.map((i) => ({ markup_percent: 35, is_promo: false, ...i })))]);
const unload = (line: string, shop: number, crates: number) => unloadLine(db, line, shop, crates);
const product = async (id: string) => (await rows<Record<string, unknown>>(db, "select sold_by, iva_percent, units_per_case, unit_price::float8 as unit_price, current_retail_price_per_kg::float8 as kg, offer_units, offer_price::float8 as offer_price, is_active from public.products where id = $1", [id]))[0];
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e: { message: string }) => e.message);

describe("IVA per line", () => {
  it("costs 1.045, 1.114 and 1.262 with tax, the same as TypeScript at 4 %", async () => {
    const got = await rows<{ iva: number; cost: number }>(db, "select v as iva, private.true_cost(1.00, v::smallint)::float8 as cost from unnest(array[4, 10, 21]) v");
    expect(got.map((r) => r.cost)).toEqual([1.045, 1.114, 1.262]);
    expect([got[0].cost, applyMarkup(1, 35)]).toEqual([trueCostPerKg(1), 1.41]);
    // 35 % markup at 1.41, 1.50 and 1.70.
    expect(got.map((r) => Math.round(r.cost * 1.35 * 100) / 100)).toEqual([1.41, 1.5, 1.7]);
  });

  it("keeps the product's rate and flags only a printed rate that differs or an unknown new kind of goods", async () => {
    const first = await ingest([weighed("Tomate"), weighed("Nuez pelada", { category_bracket: "Frutos Secos" }), cases("Cola 2 L", { units_per_case: 12, iva_percent: 21, final_unit_price: 1.5 })]);
    expect(first.map((l) => l.needs_review)).toEqual([false, true, false]);
    await publish([{ invoice_line_id: first[0].invoice_line_id, final_retail_price_per_kg: 1.41 }]);
    await unload(first[0].invoice_line_id, 1, 2);
    await recordSale(db, { shopId: 1, items: [{ product_id: first[0].product_id, grams_sold: 1000, price_per_kg: 1.41 }] });
    // Next invoice prints 10 %: asked, and once published the product has it; last week's sale keeps its cost.
    const second = await ingest([weighed("Tomate", { iva_percent: 10 })], "2");
    expect(second[0].needs_review).toBe(true);
    await publish([{ invoice_line_id: second[0].invoice_line_id, final_retail_price_per_kg: 1.5 }]);
    expect(await product(first[0].product_id)).toMatchObject({ iva_percent: 10, kg: 1.5 });
    expect(await value(db, "(select cost_per_kg_snapshot::float8 from public.sale_items)")).toBe(1.045);
    await recordSale(db, { shopId: 1, items: [{ product_id: first[0].product_id, grams_sold: 1000, price_per_kg: 1.5 }] });
    expect(await value(db, "(select cost_per_kg_snapshot::float8 from public.sale_items order by created_at desc, id desc limit 1)")).toBe(1.114);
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
});

describe("leftovers and prices", () => {
  it("a leftover stays until closed, closing adds no stock, and it can be opened again", async () => {
    const [line] = await ingest([weighed("Kiwi", { crates_bought: 3, total_weight_grams: 30_000 })]);
    await unload(line.invoice_line_id, 1, 2);
    await publish([{ invoice_line_id: line.invoice_line_id, final_retail_price_per_kg: 2 }]);
    const ledger = () => value(db, "(select count(*)::int from public.inventory_ledger)");
    const listed = () => value(db, "(select count(*)::int from public.invoice_lines where status = 'published' and crates_unloaded < crates_bought and leftover_closed_at is null)");
    const before = await ledger();
    expect(await listed()).toBe(1);
    await db.query("select public.close_leftover_line($1, 'not_arrived')", [line.invoice_line_id]);
    expect([await listed(), await ledger()]).toEqual([0, before]);
    await db.query("select public.close_leftover_line($1, null)", [line.invoice_line_id]);
    expect(await listed()).toBe(1);
    expect(await code(db.query("select public.close_leftover_line($1, 'lost')", [line.invoice_line_id]))).toBe("INVALID_PAYLOAD");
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
});
