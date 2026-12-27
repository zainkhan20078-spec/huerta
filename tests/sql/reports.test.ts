import { beforeAll, describe, expect, it } from "vitest";
import { createProduct, createTestDb, expectRpcError, ingest, invoicePayload, publish, recordSale, rows, setupTestDb, stockedProduct, value } from "./helpers";

/**
 * Hand-computed fixture. T = today (Madrid), D1 = T - 2.
 *   Aguacate (cost 1.50, 50 kg unloaded at Shop 1), Boniato (never costed).
 *   s1 Shop 1 D1 10:00  Aguacate 1000 g @ 2.50 = 2.50 ; Boniato 500 g @ 3.00 = 1.50
 *   s2 Shop 1 D1 18:00  Aguacate 2000 g @ 2.50 = 5.00
 *   s3 Shop 2 D1 12:00  Aguacate 1500 g @ 2.40 = 3.60
 *   s4 Shop 3 D1 23:30  Boniato 1000 g @ 3.00 = 3.00   (still D1 in Madrid)
 *   s5 Shop 3 T-1 00:30 Aguacate 100 g @ 2.50 = 0.25   (next Madrid day)
 *   s6 Shop 1 T-8 12:00 Aguacate 999 g   (outside the forecast window)
 *   s7 Shop 1 T   00:00 Aguacate 777 g   (p_day itself: outside the window)
 */
const db = setupTestDb();
let avocado: string;
let sweetPotato: string;
let today: string;
let d1: string;
let dMinus1: string;

async function madrid(dayOffset: number, time: string): Promise<string> {
  return value<string>(
    db(),
    "(((((now() at time zone 'Europe/Madrid')::date + $1::int) + $2::time) at time zone 'Europe/Madrid'))::text",
    [dayOffset, time],
  );
}

beforeAll(async () => {
  today = await value<string>(db(), "((now() at time zone 'Europe/Madrid')::date)::text");
  d1 = await value<string>(db(), "((now() at time zone 'Europe/Madrid')::date - 2)::text");
  dMinus1 = await value<string>(db(), "((now() at time zone 'Europe/Madrid')::date - 1)::text");

  avocado = (await stockedProduct(db(), { name: "Aguacate", shopId: 1, crates: 5, grams: 50_000, cost: 1.5, price: 2.5 })).productId;
  sweetPotato = await createProduct(db(), { name: "Boniato", pricePerKg: 3 });

  const sale = (shopId: number, soldAt: string, items: [string, number, number][]) =>
    recordSale(db(), { shopId, soldAt, items: items.map(([product_id, grams_sold, price_per_kg]) => ({ product_id, grams_sold, price_per_kg })) });

  await sale(1, await madrid(-2, "10:00"), [
    [avocado, 1000, 2.5],
    [sweetPotato, 500, 3],
  ]);
  await sale(1, await madrid(-2, "18:00"), [[avocado, 2000, 2.5]]);
  await sale(2, await madrid(-2, "12:00"), [[avocado, 1500, 2.4]]);
  await sale(3, await madrid(-2, "23:30"), [[sweetPotato, 1000, 3]]);
  await sale(3, await madrid(-1, "00:30"), [[avocado, 100, 2.5]]);
  await sale(1, await madrid(-8, "12:00"), [[avocado, 999, 2.5]]);
  await sale(1, await madrid(0, "00:00"), [[avocado, 777, 2.5]]);
});

interface DailyRow {
  day: string;
  shop_id: number;
  tickets: number;
  line_items: number;
  revenue: string;
  avg_basket: string;
  gross_margin_eur: string | null;
}

const DAILY_COLUMNS = `day::text, shop_id::int, tickets::int, line_items::int, revenue::text, avg_basket::text, gross_margin_eur::text`;

describe("daily sales (spec §S7)", () => {
  it("v_daily_shop_sales reproduces the §S7 query per Madrid day", async () => {
    const view = await rows<DailyRow>(db(), `select ${DAILY_COLUMNS} from public.v_daily_shop_sales where day in ($1, $2) order by day, shop_id`, [d1, dMinus1]);
    expect(view).toEqual([
      { day: d1, shop_id: 1, tickets: 2, line_items: 3, revenue: "9.00", avg_basket: "4.50", gross_margin_eur: "2.80" },
      { day: d1, shop_id: 2, tickets: 1, line_items: 1, revenue: "3.60", avg_basket: "3.60", gross_margin_eur: "1.25" },
      { day: d1, shop_id: 3, tickets: 1, line_items: 1, revenue: "3.00", avg_basket: "3.00", gross_margin_eur: null },
      { day: dMinus1, shop_id: 3, tickets: 1, line_items: 1, revenue: "0.25", avg_basket: "0.25", gross_margin_eur: "0.09" },
    ]);

    // Literal §S7 text against the same data: identical numbers.
    const spec = await rows<DailyRow>(
      db(),
      `select ${DAILY_COLUMNS} from (
         SELECT
           DATE(s.created_at AT TIME ZONE 'Europe/Madrid') AS day,
           s.shop_id,
           COUNT(DISTINCT s.id) AS tickets,
           COUNT(si.id) AS line_items,
           ROUND(SUM(si.line_total), 2) AS revenue,
           ROUND(SUM(si.line_total) / NULLIF(COUNT(DISTINCT s.id), 0), 2) AS avg_basket,
           ROUND(SUM((si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * (si.grams_sold / 1000.0)), 2) AS gross_margin_eur
         FROM sales s
         JOIN sale_items si ON si.sale_id = s.id
         GROUP BY 1, 2) q
       order by day, shop_id`,
    );
    const all = await rows<DailyRow>(db(), `select ${DAILY_COLUMNS} from public.v_daily_shop_sales order by day, shop_id`);
    expect(all).toEqual(spec);
  });

  it("daily_shop_sales filters by inclusive Madrid-day range and matches the view", async () => {
    const one = await rows<DailyRow>(db(), `select ${DAILY_COLUMNS} from public.daily_shop_sales($1::date, $1::date)`, [d1]);
    const view = await rows<DailyRow>(db(), `select ${DAILY_COLUMNS} from public.v_daily_shop_sales where day = $1 order by shop_id`, [d1]);
    expect(one).toEqual(view);
    expect(one).toHaveLength(3);

    const range = await rows<DailyRow>(db(), `select ${DAILY_COLUMNS} from public.daily_shop_sales($1::date, $2::date)`, [d1, dMinus1]);
    expect(range.map((r) => `${r.day}/${r.shop_id}`)).toEqual([`${d1}/1`, `${d1}/2`, `${d1}/3`, `${dMinus1}/3`]);

    await expectRpcError(value(db(), "(select count(*) from public.daily_shop_sales($1::date, $2::date))", [dMinus1, d1]), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "(select count(*) from public.daily_shop_sales(null, $1::date))", [d1]), "INVALID_PAYLOAD");
  });
});

describe("report_sales_by_product_shop", () => {
  it("groups one Madrid day by product × shop, excluding uncosted lines from cost and margin", async () => {
    const report = await rows<{
      product_name: string;
      category_bracket: string;
      shop_id: number;
      grams_sold: number;
      revenue: string;
      cost_eur: string;
      gross_margin_eur: string;
      lines_without_cost: number;
      cost_known_revenue: string;
    }>(
      db(),
      `select product_name, category_bracket::text, shop_id::int, grams_sold::int, revenue::text, cost_eur::text,
              gross_margin_eur::text, lines_without_cost, cost_known_revenue::text
         from public.report_sales_by_product_shop($1::date)`,
      [d1],
    );
    expect(report).toEqual([
      { product_name: "Aguacate", category_bracket: "Fruta", shop_id: 1, grams_sold: 3000, revenue: "7.50", cost_eur: "4.70", gross_margin_eur: "2.80", lines_without_cost: 0, cost_known_revenue: "7.50" },
      { product_name: "Aguacate", category_bracket: "Fruta", shop_id: 2, grams_sold: 1500, revenue: "3.60", cost_eur: "2.35", gross_margin_eur: "1.25", lines_without_cost: 0, cost_known_revenue: "3.60" },
      { product_name: "Boniato", category_bracket: "Fruta", shop_id: 1, grams_sold: 500, revenue: "1.50", cost_eur: "0", gross_margin_eur: "0", lines_without_cost: 1, cost_known_revenue: "0" },
      { product_name: "Boniato", category_bracket: "Fruta", shop_id: 3, grams_sold: 1000, revenue: "3.00", cost_eur: "0", gross_margin_eur: "0", lines_without_cost: 1, cost_known_revenue: "0" },
    ]);
    expect(await value<number>(db(), "(select count(*)::int from public.report_sales_by_product_shop($1::date))", [today])).toBe(1);
    await expectRpcError(value(db(), "(select count(*) from public.report_sales_by_product_shop(null))"), "INVALID_PAYLOAD");
  });

  it("reports cost_known_revenue = revenue of the costed lines only (margin-percent denominator)", async () => {
    const fresh = await createTestDb();
    try {
      const day = await value<string>(fresh, "((now() at time zone 'Europe/Madrid')::date - 1)::text");
      const at = (time: string) => value<string>(fresh, "((($1::date + $2::time) at time zone 'Europe/Madrid'))::text", [day, time]);
      const sell = async (productId: string, grams: number, time: string) =>
        recordSale(fresh, { shopId: 1, soldAt: await at(time), items: [{ product_id: productId, grams_sold: grams, price_per_kg: 2 }] });

      // Sold once before the product was ever costed, then twice after its first published factura.
      const mixed = await createProduct(fresh, { name: "Granada" });
      await sell(mixed, 1000, "09:00"); // 2.00 €, no cost snapshot
      const res = await ingest(fresh, invoicePayload({ lines: [{ name: "Granada", crates: 1, grams: 10_000, cost: 1.5, price: 2 }] }));
      await publish(fresh, [{ invoice_line_id: res.lines[0].invoice_line_id, final_retail_price_per_kg: 2 }]);
      await sell(mixed, 333, "10:00"); // 0.67 €
      await sell(mixed, 333, "11:00"); // 0.67 €

      const row = await rows<Record<string, string | number>>(
        fresh,
        `select revenue::text, cost_eur::text, gross_margin_eur::text, lines_without_cost, cost_known_revenue::text
           from public.report_sales_by_product_shop($1::date)`,
        [day],
      );
      expect(row).toEqual([
        { revenue: "3.34", cost_eur: "1.04", gross_margin_eur: "0.29", lines_without_cost: 1, cost_known_revenue: "1.34" },
      ]);
    } finally {
      await fresh.close();
    }
  });
});

describe("daily_spoilage", () => {
  it("sums one Madrid day of merma per shop × product as positive grams", async () => {
    const fresh = await createTestDb();
    try {
      const day = await value<string>(fresh, "((now() at time zone 'Europe/Madrid')::date - 1)::text");
      const lettuce = await createProduct(fresh, { name: "Lechuga", category: "Verdura" });
      const apple = await createProduct(fresh, { name: "Manzana" });
      const spoil = (shopId: number, productId: string, grams: number, madridTime: string, dayOffset = 0) =>
        fresh.query(
          `insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at)
           values ($1, $2, $3, 'spoilage', gen_random_uuid(), ((($4::date + $5::int) + $6::time) at time zone 'Europe/Madrid'))`,
          [shopId, productId, -grams, day, dayOffset, madridTime],
        );
      await spoil(1, lettuce, 400, "00:00"); // first instant of the day
      await spoil(1, lettuce, 250, "23:59:59.999");
      await spoil(2, lettuce, 1000, "12:00");
      await spoil(1, apple, 300, "09:00");
      await spoil(1, apple, 999, "23:59:59.999", -1); // previous day
      await spoil(1, apple, 777, "00:00", 1); // next day
      const saleAt = await value<string>(fresh, "((($1::date + time '10:00') at time zone 'Europe/Madrid'))::text", [day]);
      await recordSale(fresh, { shopId: 1, soldAt: saleAt, items: [{ product_id: apple, grams_sold: 500, price_per_kg: 2 }] }); // not merma

      expect(await rows(fresh, "select shop_id, product_id::text, product_name, grams::int from public.daily_spoilage($1::date)", [day])).toEqual([
        { shop_id: 1, product_id: lettuce, product_name: "Lechuga", grams: 650 },
        { shop_id: 1, product_id: apple, product_name: "Manzana", grams: 300 },
        { shop_id: 2, product_id: lettuce, product_name: "Lechuga", grams: 1000 },
      ]);
      expect(await rows(fresh, "select grams::int from public.daily_spoilage(($1::date - 1))", [day])).toEqual([{ grams: 999 }]);
      await expectRpcError(value(fresh, "(select count(*) from public.daily_spoilage(null))"), "INVALID_PAYLOAD");
    } finally {
      await fresh.close();
    }
  });
});

describe("forecast_inputs", () => {
  beforeAll(async () => {
    // Hermetic window: the production calendar (20261216000100_calendar.sql) would make
    // open_days_7d depend on the day the suite runs. calendar.test.ts covers those rows.
    await db().query("delete from public.calendar_events");
    // Closures: one date counted once even with two events; others outside window / not closed.
    await db().query(
      `insert into public.calendar_events (event_date, event_name, shops_closed, demand_multiplier) values
         ($1::date - 3, 'Cierre A', true, 1), ($1::date - 3, 'Cierre B', true, 1),
         ($1::date, 'Cierre hoy', true, 1), ($1::date - 8, 'Cierre antiguo', true, 1),
         ($1::date - 4, 'Fiesta abierta', false, 1.5)`,
      [today],
    );
    await db().query(
      `insert into public.purchase_baselines (product_id, weekday, baseline_crates) values
         ($1, extract(dow from $2::date)::smallint, 12),
         ($1, ((extract(dow from $2::date)::int + 1) % 7)::smallint, 99)`,
      [avocado, today],
    );

    // Historical purchases of Aguacate (published, no unloading -> no stock impact).
    const purchase = async (daysAgo: number, crates: number[], doPublish = true) => {
      const date = await value<string>(db(), "(($1::date - $2::int))::text", [today, daysAgo]);
      const res = await ingest(
        db(),
        invoicePayload({ date, lines: crates.map((c) => ({ name: "Aguacate", crates: c, grams: c * 10_000, cost: 1.5, price: 2.5 })) }),
      );
      if (doPublish) await publish(db(), res.lines.map((l) => ({ invoice_line_id: l.invoice_line_id, final_retail_price_per_kg: 2.5 })));
    };
    await purchase(7, [4]);
    await purchase(14, [3, 5]);
    await purchase(21, [10], false); // draft: ignored
    await purchase(1, [50]); // other weekday: ignored
    await purchase(35, [50]); // older than 28 days: ignored

    await createProduct(db(), { name: "Inactivo", active: false });
  });

  it("returns the 7-day window, open days, clamped stock and baselines for active products", async () => {
    const out = await rows<{
      product_name: string;
      default_crate_weight_grams: number;
      grams_sold_7d: number;
      open_days_7d: number;
      current_stock_grams: number;
      configured_baseline_crates: number | null;
      historical_baseline_crates: string | null;
    }>(
      db(),
      `select product_name, default_crate_weight_grams, grams_sold_7d::int, open_days_7d, current_stock_grams::int,
              configured_baseline_crates, historical_baseline_crates::text
         from public.forecast_inputs($1::date)`,
      [today],
    );
    expect(out).toEqual([
      {
        product_name: "Aguacate",
        default_crate_weight_grams: 10_000,
        grams_sold_7d: 4600, // 3000 + 1500 (D1) + 100 (T-1); T-8 and T are outside
        open_days_7d: 6,
        current_stock_grams: 45_224, // Shop 1: 50000 - 3000 - 999 - 777; Shops 2/3 negative -> 0
        configured_baseline_crates: 12,
        historical_baseline_crates: "6.00", // (4 + (3 + 5)) / 2 invoice days
      },
      {
        product_name: "Boniato",
        default_crate_weight_grams: 10_000,
        grams_sold_7d: 1500,
        open_days_7d: 6,
        current_stock_grams: 0,
        configured_baseline_crates: null,
        historical_baseline_crates: null,
      },
    ]);
  });

  it("never reports fewer than 1 open day and validates p_day", async () => {
    await db().query(
      `insert into public.calendar_events (event_date, event_name, shops_closed)
       select d::date, 'Cierre total', true from generate_series($1::date - 30, $1::date - 20, interval '1 day') d`,
      [today],
    );
    const open = await value<number>(db(), "(select min(open_days_7d) from public.forecast_inputs($1::date - 20))", [today]);
    expect(open).toBe(1);
    await expectRpcError(value(db(), "(select count(*) from public.forecast_inputs(null))"), "INVALID_PAYLOAD");
  });
});
