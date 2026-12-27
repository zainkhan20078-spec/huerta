import { describe, expect, it } from "vitest";
import { COST_SURCHARGE_PERCENT, MAX_COST_PER_KG, trueCostPerKg } from "@/lib/money";
import { createProduct, expectRpcError, one, recordSale, rows, setupTestDb, stockedProduct, value } from "./helpers";

/**
 * The tax-inclusive cost (IVA 4 % + recargo de equivalencia 0,5 %) and the list price
 * recorded on every sale line (20261227000000_cost_surcharge_price_check.sql).
 */

const db = setupTestDb();

interface Snapshot {
  price: string;
  list: string | null;
  cost: string | null;
}

const snapshot = (saleId: string) =>
  one<Snapshot>(
    db(),
    "select price_per_kg_snapshot::text as price, list_price_per_kg::text as list, cost_per_kg_snapshot::text as cost from public.sale_items where sale_id = $1",
    [saleId],
  );

const today = () => value<string>(db(), "(now() at time zone 'Europe/Madrid')::date::text");

describe("private.true_cost_per_kg", () => {
  it("agrees with trueCostPerKg() in src/lib/money.ts, half-up ties included", async () => {
    expect(COST_SURCHARGE_PERCENT).toBe(4.5);
    // 0.0100 and 0.0300 land exactly on a 5th-decimal tie.
    const costs = [0, 0.0001, 0.01, 0.03, 0.85, 1, 1.1, 1.2345, 1.5, 1.8125, 2, 2.3999, 9.99, 60, MAX_COST_PER_KG];
    for (let i = 1; i <= 2000; i += 7) costs.push(i / 10_000, i / 100);
    const sql = await rows<{ cost: string }>(
      db(),
      "select private.true_cost_per_kg(t.c::numeric(10,4))::float8::text as cost from unnest($1::text[]) with ordinality as t (c, n) order by t.n",
      [costs.map(String)],
    );
    expect(sql.map((r) => Number(r.cost))).toEqual(costs.map(trueCostPerKg));
  });

  it("keeps an unknown cost unknown", async () => {
    expect(await value<string | null>(db(), "private.true_cost_per_kg(null)::text")).toBeNull();
  });
});

describe("sale line snapshots", () => {
  it("stores the tax-inclusive cost, leaving the invoice line as printed", async () => {
    const { productId, lineId } = await stockedProduct(db(), { name: "Melón", cost: 2, price: 3 });
    const sale = await recordSale(db(), { shopId: 1, items: [{ product_id: productId, grams_sold: 1000, price_per_kg: 3 }] });
    expect(await snapshot(sale.sale_id)).toEqual({ price: "3.00", list: "3.00", cost: "2.0900" });
    expect(await value<string>(db(), "(select cost_per_kg::text from public.invoice_lines where id = $1)", [lineId])).toBe("2.0000");
  });

  it("records the list price of the moment and accepts a sale at another price", async () => {
    const productId = await createProduct(db(), { name: "Sandía", pricePerKg: 1.5 });
    const sale = await recordSale(db(), { shopId: 2, items: [{ product_id: productId, grams_sold: 1000, price_per_kg: 0.99 }] });
    expect(sale.total_amount).toBe(0.99);
    expect(await snapshot(sale.sale_id)).toEqual({ price: "0.99", list: "1.50", cost: null });
  });

  it("records no list price for a product that has none (0 €/kg)", async () => {
    const productId = await createProduct(db(), { name: "Sin precio", pricePerKg: 0 });
    const sale = await recordSale(db(), { shopId: 2, items: [{ product_id: productId, grams_sold: 100, price_per_kg: 1 }] });
    expect((await snapshot(sale.sale_id)).list).toBeNull();
  });

  it("does not touch the recorded figures on an idempotent replay", async () => {
    const { productId } = await stockedProduct(db(), { name: "Nectarina", cost: 1, price: 2 });
    const saleId = "7c000000-0000-4000-8000-000000000001";
    const items = [{ product_id: productId, grams_sold: 500, price_per_kg: 2 }];
    await recordSale(db(), { shopId: 3, saleId, items });
    await db().query("update public.products set current_retail_price_per_kg = 9 where id = $1", [productId]);
    const replay = await recordSale(db(), { shopId: 3, saleId, items });
    expect(replay.duplicate).toBe(true);
    expect(await snapshot(saleId)).toEqual({ price: "2.00", list: "2.00", cost: "1.0450" });
  });
});

describe("daily_price_mismatches", () => {
  it("groups one Madrid day's mismatches by shop, product and prices; matching and unpriced lines are left out", async () => {
    await db().exec("truncate public.sale_items cascade");
    const kiwi = await createProduct(db(), { name: "Kiwi", pricePerKg: 3 });
    const higo = await createProduct(db(), { name: "Higo", pricePerKg: 5 });
    const unpriced = await createProduct(db(), { name: "Nuevo", pricePerKg: 0 });
    const sell = (shopId: number, product_id: string, price_per_kg: number) =>
      recordSale(db(), { shopId, items: [{ product_id, grams_sold: 1000, price_per_kg }] });
    await sell(1, kiwi, 2.5);
    await sell(1, kiwi, 2.5);
    await sell(1, kiwi, 3); // list price: no mismatch
    await sell(1, higo, 5.5);
    await sell(2, kiwi, 2);
    await sell(2, unpriced, 1);
    // A row from before the migration has no list price.
    const old = await sell(3, kiwi, 1);
    await db().query("update public.sale_items set list_price_per_kg = null where sale_id = $1", [old.sale_id]);

    const read = (day: string) =>
      rows(
        db(),
        `select shop_id::int, product_name, sold_price_per_kg::text as sold, list_price_per_kg::text as list, lines::int
           from public.daily_price_mismatches($1::date)`,
        [day],
      );
    expect(await read(await today())).toEqual([
      { shop_id: 1, product_name: "Higo", sold: "5.50", list: "5.00", lines: 1 },
      { shop_id: 1, product_name: "Kiwi", sold: "2.50", list: "3.00", lines: 2 },
      { shop_id: 2, product_name: "Kiwi", sold: "2.00", list: "3.00", lines: 1 },
    ]);
    expect(await read("2000-01-01")).toEqual([]);
    await expectRpcError(value(db(), "(select count(*) from public.daily_price_mismatches(null))"), "INVALID_PAYLOAD");
  });
});
