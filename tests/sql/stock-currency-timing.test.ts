import { describe, expect, it } from "vitest";
import { createTestDb, value } from "./helpers";

/**
 * stock_currency walks every opening day since each shop's first delivery and asks whether it
 * had sales. Written as NOT EXISTS, the planner made that an anti join over all the shop's
 * sales: 3.8 s on the data below. By index it takes about 0.1 s; the limit leaves a wide
 * margin for a loaded machine and still fails on the slow form.
 */

const LIMIT_MS = 1_500;
const TICKETS_A_DAY = 300;

describe("stock_currency on a year of sales", () => {
  it("answers within the limit, with the days without sales", { timeout: 300_000 }, async () => {
    const db = await createTestDb();
    try {
      // 3 shops × 2027: no sales on holidays, on 15 June in shop 2, or on shop 3's Sundays.
      await db.exec(`
        insert into public.products (name, default_crate_weight_grams, current_retail_price_per_kg, is_active)
        select 'P' || g, 10000, 2.00, true from generate_series(1, 50) g;
        insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at)
        select s, p.id, 60000, 'unloading', gen_random_uuid(), timestamptz '2027-01-01 07:00+01'
          from generate_series(1, 3) s cross join public.products p;
        insert into public.sales (id, shop_id, total_amount, payment_method, created_at, received_at)
        select gen_random_uuid(), s, 3.00, 'cash', ts, ts
          from (select s, date '2027-01-01' + d as day,
                       (date '2027-01-01' + d + time '08:00' + make_interval(secs => t * 140)) at time zone 'Europe/Madrid' as ts
                  from generate_series(1, 3) s cross join generate_series(0, 364) d cross join generate_series(0, ${TICKETS_A_DAY - 1}) t) x
         where not exists (select 1 from public.calendar_events ce where ce.shops_closed and ce.event_date = x.day)
           and not (s = 2 and x.day = date '2027-06-15')
           and not (s = 3 and extract(dow from x.day) = 0);
      `);

      const started = performance.now();
      const answer = await value<{ shops: Array<{ shop_id: number; gap_before: string | null; gap_on_day: boolean }> }>(db, "public.stock_currency($1)", [
        "2027-12-31",
      ]);
      const elapsed = performance.now() - started;

      expect([...answer.shops].sort((a, b) => a.shop_id - b.shop_id)).toEqual([
        { shop_id: 1, gap_before: null, gap_on_day: false, restarted: false, restart_day: null },
        { shop_id: 2, gap_before: "2027-06-15", gap_on_day: false, restarted: false, restart_day: null },
        { shop_id: 3, gap_before: "2027-12-26", gap_on_day: false, restarted: false, restart_day: null },
      ]);
      expect(elapsed, `stock_currency took ${Math.round(elapsed)} ms`).toBeLessThan(LIMIT_MS);
    } finally {
      await db.close();
    }
  });
});
