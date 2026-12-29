import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { applyMarkup, offerSaves, trueCost } from "@/lib/money";
import { PriceBookSchema } from "@/lib/price-book";
import { PACKAGED_COLUMNS, PACKAGED_GOODS, packagedGoodsRows, packagedPicture } from "@/lib/public-demo/packaged-goods";
import { createTestDb, recordSale, rows, setTills, value } from "../sql/helpers";

/** Rows for a later release: they fit the database, and nothing of the demo loads them yet. */

it("fit every rule of the tables, stand in the stock, and sell with their offers and their cost", async () => {
  const db = await createTestDb();
  try {
    await setTills(db, [1, 2]);
    const at = new Date(Date.now() - 3_600_000).toISOString();
    const made = packagedGoodsRows({ day: at.slice(0, 10), at, shops: [1, 2, 3], supplierId: null });
    await db.exec("set session_replication_role = replica");
    for (const [table, columns] of Object.entries(PACKAGED_COLUMNS)) {
      for (const row of made[table as keyof typeof PACKAGED_COLUMNS]) await db.query(`insert into public.${table} (${columns}) values (${row.map((_, i) => `$${i + 1}`).join(", ")})`, row);
    }
    await db.exec("set session_replication_role = origin; select private.rebuild_stock_levels()");
    expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
    const book = PriceBookSchema.parse(await value(db, "public.price_book()"));
    expect(book.map((p) => [p.name, p.sold_by, p.min_units, p.last_purchase?.cost_per_unit]).sort()).toEqual(PACKAGED_GOODS.map((g) => [g.name, "unit", g.minUnits, g.cost / 100]).sort());
    const cola = book.find((p) => p.name.startsWith("Refresco"))!;
    const { total_amount } = await recordSale(db, { shopId: 1, items: [{ product_id: cola.product_id, units_sold: 3, unit_price: 1.5, offer_units: 2, offer_price: 2.8 }] });
    expect([total_amount, await value(db, "(select units::int from public.stock_levels where shop_id = 1 and product_id = $1)", [cola.product_id])]).toEqual([4.3, 9]);
    expect(await rows(db, "select cost_per_unit_snapshot::float8 as cost, list_line_total::float8 as list from public.sale_items")).toEqual([{ cost: 1.262, list: 4.3 }]);
  } finally {
    await db.close();
  }
});

it("no price is under its cost, no offer saves nothing, and none is sold under it", () => {
  for (const g of PACKAGED_GOODS) {
    const cost = trueCost(g.cost / 100, g.iva);
    expect([g.name, g.price / 100 > cost, applyMarkup(g.cost / 100, 0, g.iva) < g.price / 100]).toEqual([g.name, true, true]);
    if (g.offer) expect([g.name, offerSaves(g.price / 100, { units: g.offer.units, price: g.offer.price / 100 }), g.offer.price / 100 > g.offer.units * cost]).toEqual([g.name, true, true]);
  }
});

it("has a picture for every one of them", () => {
  for (const g of PACKAGED_GOODS) expect(existsSync(`public${packagedPicture(g.name)}`), g.name).toBe(true);
});

it("nobody sees them: the demo's engine does not know the file", () => {
  for (const file of ["engine", "trade", "evenings", "visitor"]) expect(readFileSync(`src/lib/public-demo/${file}.ts`, "utf8")).not.toContain("packaged-goods");
});
