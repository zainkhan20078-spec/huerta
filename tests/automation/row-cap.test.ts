import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { adviceFor } from "@/lib/forecast/advice";
import { readAdvice } from "@/lib/forecast/data";
import { loadNightlyInputs } from "@/lib/reports/nightly-data";
import { formatNightlyReport } from "@/lib/reports/nightly-format";
import { buildNightlyReport } from "@/lib/reports/nightly-report";
import { madridToday } from "@/lib/time";
import { createTestDb, recordSale, rows } from "../sql/helpers";
import { supabaseOver } from "../support/pglite-supabase";

/**
 * PostgREST answers at most max_rows (1000 on Supabase, supabase/config.toml) rows of a
 * function and drops the rest without an error. 400 products sold in 3 shops are 1200 rows of
 * report_sales_by_product_shop; 1100 active products are 1100 rows of forecast_inputs. The
 * client here applies the cap as PostgREST does.
 */

const SOLD = 400;
const PRODUCTS = 1100;
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
  await db.query(
    `insert into public.products (name, default_crate_weight_grams, current_retail_price_per_kg, is_active)
     select 'Producto ' || lpad(g::text, 4, '0'), 10000, 2.00, true from generate_series(1, $1::int) g`,
    [PRODUCTS],
  );
  const ids = (await rows<{ id: string }>(db, "select id from public.products order by name limit $1", [SOLD])).map((r) => r.id);
  for (const shopId of [1, 2, 3]) {
    for (let i = 0; i < ids.length; i += 200) {
      await recordSale(db, { shopId, items: ids.slice(i, i + 200).map((id) => ({ product_id: id, grams_sold: 1_000, price_per_kg: 2 })) });
    }
  }
});

afterAll(async () => {
  await db?.close();
});

const capped = () => supabaseOver(db, { maxRows: 1000 });

describe("PostgREST's 1000-row cap", () => {
  it("cuts a plain read of the report's rows without any error", async () => {
    const { data, error } = await capped().rpc("report_sales_by_product_shop", { p_day: madridToday() });
    expect(error).toBeNull();
    expect(data).toHaveLength(1000);
  });

  it("does not cut the 21:30 report", async () => {
    const day = madridToday();
    const report = buildNightlyReport(await loadNightlyInputs(capped(), day));
    expect(report.products).toHaveLength(SOLD);
    expect(report.combined.revenue).toBe(SOLD * 3 * 2);
    expect(report.combined.grams_sold).toBe(SOLD * 3 * 1_000);
    // Exactly the message an uncapped database gives.
    const whole = buildNightlyReport(await loadNightlyInputs(supabaseOver(db), day));
    expect(formatNightlyReport(report, { locale: "es", style: "plain" })).toBe(formatNightlyReport(whole, { locale: "es", style: "plain" }));
  });

  it("does not cut the 04:30 forecast", async () => {
    const day = madridToday();
    const inputs = await readAdvice(capped(), day, new Date());
    expect(inputs.products).toHaveLength(PRODUCTS);
    expect(new Set(inputs.products.map((r) => r.product_id)).size).toBe(PRODUCTS);
    // Every product and shop of today's sales, too: they come as one value, which is never cut.
    expect(inputs.history.days).toHaveLength(SOLD * 3);
    const { result } = adviceFor(inputs);
    expect(result.products.length + result.skipped).toBe(PRODUCTS);
  });
});
