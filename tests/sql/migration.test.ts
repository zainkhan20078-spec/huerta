import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { InventoryRowSchema } from "@/lib/contracts";
import { adviceFor } from "@/lib/forecast/advice";
import { readAdvice } from "@/lib/forecast/data";
import { ShopDaysSchema } from "@/lib/shop-day";
import { supabaseOver } from "../support/pglite-supabase";
import { addDays, madridToday } from "@/lib/time";
import { applyMigrations, createTestDb, migrationFiles, one, readSql, ROOT, rows, setNow, setupTestDb, SQL_FILES, value } from "./helpers";

const db = setupTestDb({ seed: true });

/** Fingerprint of everything the migration and seed create. */
async function fingerprint(target: PGlite): Promise<Record<string, number>> {
  return one<Record<string, number>>(
    target,
    `select
       (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace) as relations,
       (select count(*)::int from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace)) as functions,
       (select count(*)::int from pg_trigger where not tgisinternal) as triggers,
       (select count(*)::int from pg_policies where schemaname = 'public') as policies,
       (select count(*)::int from public.shops) as shops,
       (select count(*)::int from public.suppliers) as suppliers,
       (select count(*)::int from public.products) as products,
       (select count(*)::int from public.invoices) as invoices,
       (select count(*)::int from public.invoice_lines) as invoice_lines,
       (select count(*)::int from public.unloading_events) as unloading_events,
       (select count(*)::int from public.inventory_ledger) as ledger,
       (select count(*)::int from public.sales) as sales,
       (select count(*)::int from public.sale_items) as sale_items,
       (select count(*)::int from public.stock_transfers) as transfers,
       (select count(*)::int from public.purchase_baselines) as baselines,
       (select count(*)::int from public.calendar_events) as calendar,
       (select count(*)::int from storage.buckets) as buckets`,
  );
}

describe("migration", () => {
  it("applies the init schema first, then the production calendar", () => {
    expect(migrationFiles()).toEqual([
      SQL_FILES.init,
      SQL_FILES.calendar,
      "supabase/migrations/20261227000000_cost_surcharge_price_check.sql",
      "supabase/migrations/20261228100000_day_close.sql",
      "supabase/migrations/20261228100100_stock_history.sql",
      "supabase/migrations/20261228100190_count_movements.sql",
      "supabase/migrations/20261228100200_closing_days_and_current_stock.sql",
      "supabase/migrations/20261228200000_feature_switches.sql",
      "supabase/migrations/20261228210000_calendar_2027_official.sql",
      "supabase/migrations/20261228220000_till_fixes.sql",
      "supabase/migrations/20261229000000_enum_values.sql",
      "supabase/migrations/20261229000100_ledger_counts.sql",
      "supabase/migrations/20261229000200_units_tax_prices.sql",
      "supabase/migrations/20261229000300_shop_days.sql",
      "supabase/migrations/20261229000400_invoice_units.sql",
      "supabase/migrations/20261229000500_till_events.sql",
      "supabase/migrations/20261229000600_waste_entries.sql",
      "supabase/migrations/20261230000000_stock_rule.sql",
      "supabase/migrations/20261230200000_shelf_counts.sql",
      "supabase/migrations/20261230300000_scale_totals.sql",
      "supabase/migrations/20261230400000_cash.sql",
      "supabase/migrations/20261230700000_closing.sql",
      "supabase/migrations/20261230800000_weighed_reports.sql",
      "supabase/migrations/20261230900000_day_close_counts.sql",
      "supabase/migrations/20261231000000_scale_prices.sql",
      "supabase/migrations/20261231100000_buying.sql",
      "supabase/migrations/20261231200000_silent_tablet_answers.sql",
      "supabase/migrations/20261231300000_count_corrections.sql",
      "supabase/migrations/20270102000000_packaged_goods.sql",
      "supabase/migrations/20270102100000_scale_products.sql",
      "supabase/migrations/20270102200000_units_per_day.sql",
      "supabase/migrations/20270102300000_poll_time.sql",
      "supabase/migrations/20270104000000_drawer_history.sql",
      "supabase/migrations/20270104100000_till_names.sql",
      "supabase/migrations/20270105000000_between_features.sql",
    ]);
  });

  it("is re-runnable: applying every migration again changes nothing", async () => {
    const fresh = await createTestDb();
    try {
      const before = await fingerprint(fresh);
      expect(before).toMatchObject({ shops: 3, buckets: 3, policies: 5, calendar: 34, products: 0, ledger: 0 });
      await applyMigrations(fresh);
      expect(await fingerprint(fresh)).toEqual(before);
    } finally {
      await fresh.close();
    }
  });

  // The migration creates "Shop 1" to "Shop 3"; the demo seed gives them Spanish names.
  it("seeds the three shops", async () => {
    expect(await rows(db(), "select id, name, address, is_active from public.shops order by id")).toEqual([
      { id: 1, name: "Tienda 1", address: "Zaragoza", is_active: true },
      { id: 2, name: "Tienda 2", address: "Zaragoza", is_active: true },
      { id: 3, name: "Tienda 3", address: "Zaragoza", is_active: true },
    ]);
  });

  it("matches src/lib/supabase/database.types.ts (scripts/gen-db-types.mjs --check)", () => {
    const out = execFileSync(process.execPath, ["scripts/gen-db-types.mjs", "--check"], { cwd: ROOT, encoding: "utf8" });
    expect(out).toContain("up to date");
  });
});

describe("demo seed", () => {
  it("is idempotent", async () => {
    const before = await fingerprint(db());
    await db().exec(readSql(SQL_FILES.seed));
    expect(await fingerprint(db())).toEqual(before);
  });

  it("builds a published factura whose unloaded grams are fully and exactly in the ledger", async () => {
    const invoices = await rows<{ number: string; status: string; lines: number }>(
      db(),
      "select invoice_number as number, status::text, (select count(*)::int from public.invoice_lines l where l.invoice_id = i.id) as lines from public.invoices i order by 1",
    );
    expect(invoices).toEqual([
      { number: "DEMO-2026-0001", status: "published", lines: 16 },
      { number: "DEMO-2026-0002", status: "draft", lines: 6 },
    ]);

    const mismatch = await rows<{ id: string }>(
      db(),
      `select l.id
         from public.invoice_lines l
         join public.invoices i on i.id = l.invoice_id and i.invoice_number = 'DEMO-2026-0001'
        where l.crates_unloaded <> l.crates_bought and l.raw_product_name <> 'KIWI HAYWARD 27'
           or l.total_weight_grams * l.crates_unloaded / l.crates_bought <> (select sum(g.grams_delta) from public.inventory_ledger g
                                        join public.unloading_events e on e.id = g.reference_id
                                       where g.movement_type = 'unloading' and e.invoice_line_id = l.id)`,
    );
    expect(mismatch).toEqual([]);
    // One crate of kiwi was never unloaded: "Descarga" has something left over to show.
    expect(await rows(db(), "select raw_product_name as name, crates_left from public.invoice_lines where status = 'published' and crates_left > 0")).toEqual([{ name: "KIWI HAYWARD 27", crates_left: 1 }]);
  });

  it("has a week of sales, never driving stock negative", async () => {
    const sales = await one<{ n: number; days: number; recent: boolean }>(
      db(),
      `select count(*)::int as n,
              count(distinct (created_at at time zone 'Europe/Madrid')::date)::int as days,
              bool_and(created_at > now() - interval '8 days' and created_at < now()) as recent
         from public.sales`,
    );
    expect(sales).toEqual({ n: 28, days: 7, recent: true });
    expect(await value<number>(db(), "(select count(*)::int from public.v_shop_live_inventory where remaining_grams < 0)")).toBe(0);
    expect(await value<number>(db(), "(select count(*)::int from public.sale_items where cost_per_kg_snapshot is null)")).toBe(0);
  });

  it("Tienda 3 charges on its scales: no tickets, a typed total for each of the last eight evenings but one, and none of them late", async () => {
    // On a day of its own: four days before some days is Christmas.
    const own = await createTestDb({ clock: true, seed: true });
    try {
      await own.exec(readSql(SQL_FILES.seed)); // loaded again, it adds nothing
      const today = madridToday(new Date(await value<string>(own, "now()::text")));
      const days = ShopDaysSchema.parse(await value(own, "public.shop_day_sales($1::date, $2::date)", [addDays(today, -8), addDays(today, -1)]));
      expect(days.filter((d) => d.shop_id === 3).map((d) => [d.state, d.revenue, d.tickets])).toEqual([
        ["total", 566.2, null], ["total", 540.1, null], ["total", 575, null], ["total", 498.75, null],
        ["missing", null, null],
        ["total", 701.15, null], ["total", 655.3, null], ["total", 612.4, null],
      ]);
      expect(await one(own, "select count(*)::int as n, bool_or(late) as late, bool_or(doubtful) as doubtful from public.till_events")).toEqual({ n: 7, late: false, doubtful: false });
      // The drawer is counted in the demo, in all three; a new installation starts without it.
      expect(await rows(own, "select shop_id, enabled from public.feature_settings where key = 'cash_count' order by 1")).toEqual([1, 2, 3].map((shop_id) => ({ shop_id, enabled: true })));
    } finally {
      await own.close();
    }
  });

  it("the evening nobody typed in Tienda 3 is an opening day, and a holiday has no total: that is no gap", async () => {
    const own = await createTestDb({ clock: true });
    try {
      // Four days before 29 December is Christmas.
      await setNow(own, "2026-12-29T09:00:00Z");
      await own.exec(readSql(SQL_FILES.seed));
      const days = ShopDaysSchema.parse(await value(own, "public.shop_day_sales('2026-12-21', '2026-12-28')")).filter((d) => d.shop_id === 3);
      expect(days.map((d) => [d.day.slice(8), d.state])).toEqual([["21", "total"], ["22", "total"], ["23", "total"], ["24", "missing"], ["25", "closed"], ["26", "total"], ["27", "total"], ["28", "total"]]);
    } finally {
      await own.close();
    }
  });

  it("gives every product a picture that is in public/demo/products", async () => {
    const products = await rows<{ name: string; image_url: string | null }>(db(), "select name, image_url from public.products where id::text like 'b1000000-%' order by name");
    expect(products).toHaveLength(24);
    expect(products.filter((p) => !p.image_url?.startsWith("/demo/products/") || !existsSync(join(ROOT, "public", p.image_url)))).toEqual([]);
  });

  it("has a partly unloaded draft, a pending transfer, baselines and the holiday calendar", async () => {
    expect(
      await one(
        db(),
        "select l.crates_bought, l.crates_unloaded from public.invoice_lines l join public.products p on p.id = l.product_id where l.status = 'draft' and p.name = 'Uva Blanca'",
      ),
    ).toEqual({ crates_bought: 20, crates_unloaded: 8 });
    expect(await value<boolean>(db(), "(select is_active from public.products where name = 'Caqui Persimon')")).toBe(false);

    expect(
      await one(db(), "select from_shop_id, to_shop_id, crates_requested, grams_amount::int as grams, status::text from public.stock_transfers"),
    ).toEqual({ from_shop_id: 3, to_shop_id: 1, crates_requested: 2, grams: 12_000, status: "pending" });

    expect(await value<number>(db(), "(select count(*)::int from public.purchase_baselines)")).toBe(30);

    // The calendar is production data (20261216000100_calendar.sql): the seed adds no rows,
    // and the grapes rule resolves to the demo 'Uva Blanca' by name pattern.
    expect(await value<number>(db(), "(select count(*)::int from public.calendar_events)")).toBe(34);
    expect(await value<number>(db(), "(select count(*)::int from public.calendar_events where cardinality(affected_product_ids) > 0)")).toBe(0);
    const grapes = await rows<{ day: string; multiplier: string; products: string[]; closed: boolean }>(
      db(),
      "select event_date::text as day, demand_multiplier::text as multiplier, affected_product_ids::text[] as products, shops_closed as closed from public.v_calendar_events where event_name = 'Nochevieja – uvas' order by 1",
    );
    expect(grapes).toEqual([
      { day: "2026-12-31", multiplier: "3.50", products: ["b1000000-0000-4000-8000-000000000006"], closed: false },
      { day: "2027-12-31", multiplier: "3.50", products: ["b1000000-0000-4000-8000-000000000006"], closed: false },
    ]);
  });

  it("uses fixed ids that satisfy the app's Zod UUID validation", async () => {
    const ids = await rows<{ id: string }>(
      db(),
      "select id::text from public.products union all select id::text from public.suppliers union all select id::text from public.sales union all select id::text from public.stock_transfers union all select event_id::text from public.till_events",
    );
    expect(ids.length).toBeGreaterThan(60);
    for (const { id } of ids) expect(z.uuid().safeParse(id).success, id).toBe(true);
  });

  it("serves a contract-valid inventory snapshot and forecast inputs", async () => {
    const snap = z
      .object({ max_ledger_id: z.number().int().positive(), rows: z.array(InventoryRowSchema).min(1) })
      .parse(await value(db(), "public.inventory_snapshot()"));
    expect(snap.rows.length % 3).toBe(0);
    const forecast = await rows<{ product_name: string; grams: number }>(
      db(),
      "select product_name, grams_sold_7d::int as grams from public.forecast_inputs((now() at time zone 'Europe/Madrid')::date) where grams_sold_7d > 0",
    );
    expect(forecast.length).toBeGreaterThan(5);
  });
});

describe("the seed for the features of release 3", () => {
  it.each(["2026-12-29", "2026-12-31", "2027-01-08", "2027-01-09"])("made on %s, his order is not marked as changed since", { timeout: 60_000 }, async (day) => {
    const own = await createTestDb({ clock: true });
    try {
      const now = `${day}T19:00:00Z`;
      await setNow(own, now);
      await own.exec(readSql(SQL_FILES.seed));
      const [order] = await rows<{ day: string }>(own, "select market_day::text as day from public.purchase_orders");
      const { result } = adviceFor(await readAdvice(supabaseOver(own), order.day, new Date(now)));
      for (const line of await rows<{ product_id: string; calculated: number }>(own, "select product_id, calculated_crates as calculated from public.purchase_order_lines")) {
        const said = result.products.find((p) => p.product_id === line.product_id)!.recommended_crates;
        expect(Math.abs(said - line.calculated), `${order.day}: ${said} and ${line.calculated}`).toBeLessThan(2);
      }
    } finally {
      await own.close();
    }
  });

  it("gives Tienda 3 four prices to key in and the next opening day a budget with two lines", async () => {
    const [shop] = await value<{ shop_id: number; prices: { name: string; old_price_per_kg: number }[]; unchecked: number; overdue: boolean }[]>(db(), "public.scale_price_status()");
    expect([shop.shop_id, shop.prices.map((p) => p.name).sort(), shop.prices.every((p) => p.old_price_per_kg !== null), shop.unchecked, shop.overdue]).toEqual([3, ["Naranja", "Patata", "Tomate Daniela", "Uva Blanca"], true, 0, false]);
    const [{ day }] = await rows<{ day: string }>(db(), "select market_day::text as day from public.purchase_orders");
    expect(await value(db(), "public.buying_inputs($1)", [day])).toMatchObject({ opens: { 1: true }, order: { budget: 600, budget_set: true, lines: [{ calculated: expect.any(Number) }, { calculated: expect.any(Number) }] } });
  });
});
