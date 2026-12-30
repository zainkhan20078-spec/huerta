import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { dayCloseCsv } from "@/lib/day-close/csv";
import { loadDayClose } from "@/lib/day-close/data";
import { filterProducts, NO_FILTER, sortProducts, tableTotals } from "@/lib/day-close/view";
import { addDays, madridToday } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createTestDb, ingest, invoicePayload, recordSale, rows, value } from "./helpers";

/**
 * 500 products in 3 shops: more rows (1500) than PostgREST returns in one answer (1000), on
 * top of 200 000 older ledger rows. The page's read must come back whole and fast. Times are
 * from PGlite (Postgres compiled to WebAssembly), slower than a real server.
 */

const PRODUCTS = 500;

describe("day close with 500 products", () => {
  // The minutes are for building 200 000 rows on a busy machine; how fast the page is stands in the two budgets at the end.
  it("returns every product and shop row despite the 1000-row cap, within the time budget", { timeout: 300_000 }, async () => {
    const db = await createTestDb();
    try {
      const day = madridToday();
      await db.query(
        `insert into public.products (name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active)
         select 'Producto ' || lpad(g::text, 3, '0'), (array['Fruta','Verdura','Hortaliza','Frutos Secos','Otros'])[1 + g % 5]::public.product_category,
                10000, 2.50, true
           from generate_series(1, $1::int) g`,
        [PRODUCTS],
      );
      // 60 days of history: deliveries and waste, all before the day under test.
      await db.query(
        `insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at)
         select 1 + (g % 3), p.id, case when g % 4 = 0 then -100 else 400 end,
                (case when g % 4 = 0 then 'spoilage' else 'unloading' end)::public.movement_type, gen_random_uuid(),
                ($1::date - 1 - (g % 60))::timestamp at time zone 'Europe/Madrid' + interval '9 hours'
           from generate_series(0, 199999) g
           join (select id, row_number() over (order by name) - 1 as n from public.products) p on p.n = g % 500`,
        [day],
      );

      // Today: a delivery of every product to the three shops, published.
      const names = (await rows<{ name: string }>(db, "select name from public.products order by name")).map((r) => r.name);
      for (let i = 0; i < names.length; i += 200) {
        await ingest(db, invoicePayload({ number: `S-${i}`, lines: names.slice(i, i + 200).map((name) => ({ name, crates: 3, grams: 30_000, cost: 1, price: 2.5 })) }));
      }
      await db.query("select public.record_unloading_event(l.id, s.id, 1) from public.invoice_lines l cross join public.shops s");
      await db.query(
        `select public.publish_invoice_lines(jsonb_agg(jsonb_build_object(
           'invoice_line_id', id, 'markup_percent', 35, 'final_retail_price_per_kg', 2.50, 'is_promo', false)))
           from public.invoice_lines`,
      );
      // Every product sold in every shop, plus waste and some transfers.
      const ids = (await rows<{ id: string }>(db, "select id from public.products order by name")).map((r) => r.id);
      for (const shopId of [1, 2, 3]) {
        for (let i = 0; i < ids.length; i += 200) {
          await recordSale(db, { shopId, items: ids.slice(i, i + 200).map((id, n) => ({ product_id: id, grams_sold: 250 + ((n * 7) % 900), price_per_kg: 2.5 })) });
        }
      }
      await db.query("select public.record_spoilage(gen_random_uuid(), 2::smallint, id, 150) from public.products where name like 'Producto 1%'");
      await db.query(
        `select public.approve_stock_transfer((public.request_stock_transfer(1::smallint, 3::smallint, id, 1)->'transfer'->>'id')::uuid)
           from public.products where name like 'Producto 2%'`,
      );
      const ledgerRows = await value<number>(db, "(select count(*)::int from public.inventory_ledger)");

      const client = supabaseOver(db, { maxRows: 1000 });
      const timings: number[] = [];
      let view = await loadDayClose(client, day);
      for (let run = 0; run < 3; run += 1) {
        const started = performance.now();
        view = await loadDayClose(client, day);
        timings.push(performance.now() - started);
      }
      const yesterday = await loadDayClose(client, addDays(day, -1));

      expect(view.products).toHaveLength(PRODUCTS);
      expect(view.checks).toMatchObject({ verdict: "balanced", rowsChecked: PRODUCTS * 3, rowsWithDifference: 0 });
      expect(view.products.every((p) => p.shops.length === 3 && p.shops.every((f) => f.sold > 0))).toBe(true);
      expect(view.summary.total.revenueCents).toBe(view.products.reduce((acc, p) => acc + p.total.revenueCents, 0));
      // Yesterday has deliveries and merma but no sales: nothing to check against, and no difference.
      expect(yesterday.checks).toMatchObject({ verdict: "unchecked", rowsWithDifference: 0 });

      const started = performance.now();
      const visible = sortProducts(filterProducts(view.products, NO_FILTER), "all", "revenue", "desc");
      const totals = tableTotals(view, visible, NO_FILTER);
      const csv = dayCloseCsv(view, visible, NO_FILTER);
      const clientSide = performance.now() - started;
      expect(csv.split("\r\n")).toHaveLength(PRODUCTS + 3); // header, rows, TOTAL, final line break
      expect(totals.figures.difference).toBe(0);

      const best = Math.min(...timings);
      console.info(
        `day close, ${PRODUCTS} products, ${ledgerRows} ledger rows: load ${timings.map((t) => Math.round(t)).join("/")} ms, ` +
          `filter+sort+totals+CSV ${Math.round(clientSide)} ms, payload ${Math.round(JSON.stringify(view).length / 1024)} kB, CSV ${Math.round(csv.length / 1024)} kB`,
      );
      // Generous limits: a shared CI runner is several times slower than a laptop.
      expect(best).toBeLessThan(10_000);
      expect(clientSide).toBeLessThan(2_000);
    } finally {
      await db.close();
    }
  });
});
