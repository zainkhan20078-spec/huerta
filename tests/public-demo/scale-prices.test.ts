import { describe, expect, it } from "vitest";
import { ScalePriceStatusSchema } from "@/lib/closing/types";
import { emptyEvenings } from "@/lib/public-demo/evenings";
import { PRICE_LIST_CHANGES, PRICE_LIST_COLUMNS, priceListDay } from "@/lib/public-demo/price-list-day";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, rows, setNow, setOpeningDays, setTills, value } from "../sql/helpers";

/** The demo's rows against the database's own rule, on the first and last day of a month. A new database each time. */

const PRICES: Record<string, number> = { "Tomate Daniela": 215, Naranja: 145, Aguacate: 485, "Plátano de Canarias": 255, Kiwi: 365 };

describe("«Precios nuevos» in the demo", () => {
  it("writes into columns the demo knows", () => {
    expect(PRICE_LIST_COLUMNS.scale_prices_set).toBe("event_id, shop_id, product_id, set_at, price_per_kg");
    expect(Object.keys(emptyEvenings())).toContain("scale_prices_set");
  });

  it.each([
    ["2026-12-01", "2026-11-28"],
    ["2026-12-31", "2026-12-29"],
  ])("on %s Tienda 3 has four prices to key in, none it never compared", async (day, confirmedDay) => {
    const db = await createTestDb({ clock: true });
    try {
      await setNow(db, await madridInstant(db, "2026-11-20", "08:00"));
      await setOpeningDays(db, 3, EVERY_DAY, "2026-10-05");
      await setTills(db, [1, 2]);
      const products = [];
      for (const [name, cents] of Object.entries(PRICES)) {
        // The test database may have some of these by name already.
        const found = await rows<{ id: string }>(db, "update public.products set current_retail_price_per_kg = $2, is_active = true where name = $1 returning id", [name, cents / 100]);
        products.push({ id: found[0]?.id ?? (await createProduct(db, { name, pricePerKg: cents / 100 })), name, priceCents: cents });
      }
      const ids = products.map((p) => p.id);
      // As the engine does: prices older than the history, and every one confirmed on its first day.
      await db.query("update public.products set is_active = (id = any($1::uuid[]))", [ids]);
      await db.query("update public.product_prices set valid_from = $1", [await madridInstant(db, "2026-11-20", "08:00")]);
      const first = await madridInstant(db, "2026-11-22", "09:05");
      for (const p of products) {
        await db.query("insert into public.scale_prices_set (event_id, shop_id, product_id, set_at, price_per_kg) values ('f3000000-0000-4000-8000-000000000001', 3, $1, $2, $3)", [p.id, first, p.priceCents / 100]);
      }
      const data = priceListDay({ shop: 3, confirmedAt: await madridInstant(db, confirmedDay, "09:05"), publishedAt: await madridInstant(db, day, "08:30"), products });
      for (const [table, columns] of Object.entries(PRICE_LIST_COLUMNS)) {
        for (const row of data[table as keyof typeof PRICE_LIST_COLUMNS]) {
          await db.query(`insert into public.${table} (${columns}) values (${row.map((_, i) => `$${i + 1}`).join(", ")})`, row);
        }
      }
      await setNow(db, await madridInstant(db, day, "08:45"));
      const [status] = ScalePriceStatusSchema.parse(await value(db, "public.scale_price_status()"));
      expect(status).toMatchObject({ shop_id: 3, unchecked: 0, overdue: false });
      expect(status.prices.map((p) => [p.code, p.name, p.old_price_per_kg, p.price_per_kg])).toEqual([
        ["12", "Tomate Daniela", 1.95, 2.15],
        ["15", "Naranja", 1.65, 1.45],
        ["31", "Aguacate", 4.65, 4.85],
        [null, "Plátano de Canarias", 2.35, 2.55],
      ]);
      expect(PRICE_LIST_CHANGES).toHaveLength(status.prices.length);
      expect(await rows(db, "select 1 from public.scale_codes where shop_id = 3")).toHaveLength(3);
    } finally {
      await db.close();
    }
  });
});
