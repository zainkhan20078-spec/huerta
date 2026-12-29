import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { createProduct, createTestDb, expectPgError, expectRpcError, recordSale, rows, stockedProduct, stockGrams, value } from "./helpers";

/** Migration 20261229000200: goods sold by unit beside weighed ones, in sales, waste and transfers. */

let db: PGlite;
beforeEach(async () => {
  db = await createTestDb();
  return () => db.close();
});

/** "Refresco Demo": cases of 12, 1.50 € each, 2 for 2.80 €, with 36 units in Shop 2. */
async function cola(units = 36): Promise<string> {
  const id = await createProduct(db, { name: "Refresco Demo", category: "Envasados", pricePerKg: 0, active: false });
  await db.query("update public.products set sold_by = 'unit', units_per_case = 12, unit_price = 1.5, offer_units = 2, offer_price = 2.8, iva_percent = 21, is_active = true where id = $1", [id]);
  await db.query("insert into public.inventory_ledger (shop_id, product_id, units_delta, movement_type, reference_id) values (2, $1, $2, 'unloading', gen_random_uuid())", [id, units]);
  return id;
}
const units = (shop: number, product: string) => value<number>(db, "(select units::int from public.stock_levels where shop_id = $1 and product_id = $2)", [shop, product]);
const OFFER = { offer_units: 2, offer_price: 2.8 };

describe("sales", () => {
  it("charges the offer saved with the ticket, also when it has changed while the ticket waited, and notes the difference", async () => {
    const id = await cola();
    const totals: number[] = [];
    for (let n = 1; n <= 5; n += 1) totals.push((await recordSale(db, { shopId: 2, items: [{ product_id: id, units_sold: n, unit_price: 1.5, ...OFFER }] })).total_amount);
    expect(totals).toEqual([1.5, 2.8, 4.3, 5.6, 7.1]);
    expect(await units(2, id)).toBe(36 - 15);

    await db.query("update public.products set offer_price = 2.5 where id = $1", [id]);
    const late = await recordSale(db, { shopId: 2, items: [{ product_id: id, units_sold: 2, unit_price: 1.5, ...OFFER }] });
    expect(late.total_amount).toBe(2.8);
    expect(await rows(db, "select line_total::float8 as charged, list_line_total::float8 as list from public.sale_items where sale_id = $1", [late.sale_id])).toEqual([{ charged: 2.8, list: 2.5 }]);
  });

  it("takes a mixed ticket, and a ticket queued by a till that only knew weights, exactly as before", async () => {
    const id = await cola();
    const apple = (await stockedProduct(db, { name: "Manzana", shopId: 2, crates: 1, grams: 10_000 })).productId;
    const mixed = await recordSale(db, { shopId: 2, items: [{ product_id: apple, grams_sold: 1234, price_per_kg: 2.99 }, { product_id: id, units_sold: 3, unit_price: 1.5, ...OFFER }] });
    expect(mixed.total_amount).toBe(3.69 + 4.3);
    expect(await recordSale(db, { shopId: 2, items: [{ product_id: apple, grams_sold: 1000, price_per_kg: 2 }] })).toMatchObject({ total_amount: 2 });
    expect([await stockGrams(db, 2, apple), await units(2, id)]).toEqual([10_000 - 2234, 33]);
  });

  it("stores no line without its quantity or its price: a check that is not known counts as passed", async () => {
    // Without a price on the list nothing else gives the empty line away.
    const free = await createProduct(db, { name: "Sin precio", pricePerKg: 0 });
    await db.exec("insert into public.sales (id, shop_id, total_amount, payment_method) values ('11111111-1111-4111-8111-111111111111', 1, 0, 'cash')");
    for (const columns of [{}, { units_sold: 1 }, { unit_price_snapshot: 1 }, { units_sold: 2, unit_price_snapshot: 1, offer_units: 2 }, { grams_sold: 100 }, { price_per_kg_snapshot: 1 }, { units_sold: 1, unit_price_snapshot: 1, grams_sold: 100 }]) {
      const names = Object.keys(columns);
      const insert = db.query(`insert into public.sale_items (${["sale_id", "product_id", "line_total", ...names].join(", ")}) values ('11111111-1111-4111-8111-111111111111', $1, 1${names.map((_, i) => `, $${i + 2}`).join("")})`, [free, ...Object.values(columns)]);
      await expectPgError(insert, /sale_items_kind_check/);
    }
  });

  it("refuses a line that mixes weight and units, half an offer, or the wrong way of selling", async () => {
    const id = await cola();
    const apple = await createProduct(db, { name: "Manzana" });
    for (const item of [
      { product_id: id, units_sold: 1, unit_price: 1.5, grams_sold: 100 },
      { product_id: id, units_sold: 2, unit_price: 1.5, offer_units: 2 },
      { product_id: id, units_sold: 0, unit_price: 1.5 },
      { product_id: id, grams_sold: 500, price_per_kg: 1 },
      { product_id: apple, units_sold: 1, unit_price: 1 },
      { product_id: apple, grams_sold: 500, price_per_kg: 1, ...OFFER },
    ])
      await expectRpcError(value(db, "public.record_sale(2::smallint, 'cash', $1::jsonb)", [JSON.stringify([item])]), "INVALID_PAYLOAD");
    expect(await value(db, "(select count(*)::int from public.sales)")).toBe(0);
  });
});

describe("waste", () => {
  it("counts at the time it happened, once, in units or in grams, and the owner can take it back", async () => {
    const id = await cola();
    const event = randomUUID();
    const noon = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const bin = () => value<{ duplicate: boolean; remaining_units: number }>(db, "public.record_spoilage(p_event_id => $1, p_shop_id => 2::smallint, p_product_id => $2, p_units => 1, p_happened_at => $3)", [event, id, noon]);
    expect(await bin()).toMatchObject({ duplicate: false, remaining_units: 35 });
    expect(await bin()).toMatchObject({ duplicate: true, remaining_units: 35 });
    expect(await value(db, "(select happened_at = $1::timestamptz from public.inventory_ledger where movement_type = 'spoilage')", [noon])).toBe(true);
    expect(await value(db, "public.void_spoilage($1)", [event])).toEqual({ event_id: event, already_voided: false });
    expect(await value(db, "public.void_spoilage($1)", [event])).toEqual({ event_id: event, already_voided: true });
    expect(await units(2, id)).toBe(36);
    // A retry of the entry after it was taken back does not bring it back.
    expect(await bin()).toMatchObject({ duplicate: true, remaining_units: 36 });
    await expectRpcError(value(db, "public.void_spoilage($1)", [randomUUID()]), "SPOILAGE_NOT_FOUND");
    await expectRpcError(value(db, "public.record_spoilage(p_event_id => $1, p_shop_id => 2::smallint, p_product_id => $2, p_grams => 100)", [randomUUID(), id]), "INVALID_PAYLOAD");
  });

  it("answers a page that still calls it the old way with exactly what it always did", async () => {
    const apple = (await stockedProduct(db, { name: "Manzana", shopId: 1, crates: 1, grams: 10_000 })).productId;
    const old = await value<Record<string, unknown>>(db, "public.record_spoilage(p_event_id => $1, p_shop_id => 1::smallint, p_product_id => $2, p_grams => 350, p_note => 'Golpe')", [randomUUID(), apple]);
    expect(Object.keys(old).sort()).toEqual(["duplicate", "ledger_id", "remaining_grams"]);
    expect(old.remaining_grams).toBe(9650);
  });
});

describe("transfers and the table rules", () => {
  it("moves whole cases, and never adds units to grams", async () => {
    const id = await cola();
    const asked = await value<{ transfer: { id: string; units_amount: number; grams_amount: number | null } }>(db, "public.request_stock_transfer(2::smallint, 1::smallint, $1, 1)", [id]);
    expect(asked.transfer).toMatchObject({ units_amount: 12, grams_amount: null });
    expect(await value(db, "public.approve_stock_transfer($1)", [asked.transfer.id])).toMatchObject({ from_remaining_units: 24, to_remaining_units: 12, from_remaining_grams: null });
    expect([await units(1, id), await units(2, id)]).toEqual([12, 24]);
    await expectPgError(db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) values (2, $1, 500, 'unloading', gen_random_uuid())", [id]), /stock_levels_one_unit/);
    await expectPgError(db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type) values (2, $1, 500, 1, 'unloading')", [id]), /inventory_ledger_one_quantity/);
  });

  it("keeps a product in the unit it was published in, and an offer never dearer than single units", async () => {
    const id = await cola();
    await expectRpcError(db.query("update public.products set sold_by = 'weight', units_per_case = null, unit_price = null, offer_units = null, offer_price = null where id = $1", [id]), "PRODUCT_UNIT_FIXED");
    await expectPgError(db.query("update public.products set offer_price = 3.01 where id = $1", [id]), /products_offer_check/);
    await expectPgError(db.query("update public.products set current_retail_price_per_kg = 1 where id = $1", [id]), /products_unit_fields_check/);
  });
});
