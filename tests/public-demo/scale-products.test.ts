import { describe, expect, it } from "vitest";
import { OtherPriceDifferencesSchema, ScaleCodesSchema } from "@/lib/closing/types";
import { hasScaleProducts, SCALE_PRODUCT_COLUMNS, scaleProductsDay } from "@/lib/public-demo/scale-products-day";
import { ShopDaysSchema } from "@/lib/shop-day";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, rows, setNow, setOpeningDays, setTills, value } from "../sql/helpers";

/** The demo's rows of a scale with its products, against the database's own reading of them. */

const DAY = "2026-12-24";

describe("«Añadir productos» in the demo", () => {
  it("one day in seven", () => {
    expect(Array.from({ length: 28 }, (_, i) => addDays("2026-12-01", i)).filter(hasScaleProducts)).toHaveLength(4);
  });

  it("a day known product by product, its stock down to the gram, one line at the price of before", async () => {
    const db = await createTestDb({ clock: true });
    try {
      await setNow(db, await madridInstant(db, "2026-12-01", "08:00"));
      await setTills(db, [1, 2]);
      await setOpeningDays(db, 3, EVERY_DAY, "2026-11-01");
      const tomato = await createProduct(db, { name: "Tomate Daniela", pricePerKg: 1.95 });
      const pear = await createProduct(db, { name: "Pera Conferencia", pricePerKg: 3 });
      await setNow(db, await madridInstant(db, addDays(DAY, -2), "08:30"));
      await db.query("insert into public.product_prices (product_id, valid_from, price_per_kg, source) values ($1, now(), 2.15, 'publish')", [tomato]);
      const data = scaleProductsDay({
        shop: 3,
        day: DAY,
        at: await madridInstant(db, DAY, "20:50"),
        opensAt: await madridInstant(db, DAY, "06:00"),
        sold: [
          { productId: tomato, code: "12", grams: 12_400, cents: 2666, listCents: 2666, priceCents: 215, cost: 1.045 },
          { productId: pear, code: "101", grams: 4000, cents: 1200, listCents: 1200, priceCents: 300, cost: null },
        ],
        old: { productId: tomato, wasCents: 195 },
      });
      for (const [table, columns] of Object.entries(SCALE_PRODUCT_COLUMNS)) {
        for (const row of data[table as keyof typeof SCALE_PRODUCT_COLUMNS]) {
          await db.query(`insert into public.${table} (${columns}) values (${row.map((_, i) => `$${i + 1}`).join(", ")})`, row);
        }
      }
      await setNow(db, await madridInstant(db, DAY, "22:00"));
      expect(ShopDaysSchema.parse(await value(db, "public.shop_day_sales($1, $1)", [DAY]))[2]).toMatchObject({ state: "detail", revenue: 36.18, lines: 2 });
      expect(ScaleCodesSchema.parse(await rows(db, "select code, product_id from public.scale_codes where shop_id = 3"))).toHaveLength(2);
      const [difference, ...others] = OtherPriceDifferencesSchema.parse(await value(db, "(public.day_close($1) -> 'other_price_differences')", [DAY]));
      expect(others).toEqual([]);
      expect(difference).toMatchObject({ source: "scale", product_id: tomato, amount: 24.18, list_amount: 26.66, old_prices: [{ price: 1.95, amount: 24.18 }] });
      expect(Number(await value(db, "(select sum(grams_delta) from public.inventory_ledger where movement_type = 'sale')"))).toBe(-16_400);
    } finally {
      await db.close();
    }
  });
});
