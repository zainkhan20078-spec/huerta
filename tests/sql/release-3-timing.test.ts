import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { addDays, madridToday } from "@/lib/time";
import { createTestDb, migrationFiles, readSql, value } from "./helpers";

/**
 * What a tablet asks for every 30 seconds and what the buying advice reads, on a year of trade: 120 products, three
 * shops, Shop 3 on its scale without one ticket and with 8 counts a night, 26 new prices a day, all of them confirmed
 * and an owner who writes his order every day. Shop 1 has never confirmed a price. The limits leave a wide margin for a
 * loaded machine, and still fail on a form that reads the year once per product.
 */

const LIMIT_MS = { poll: 2_500, status: 1_500, buying: 2_500, history: 5_000, close: 4_000 };
let db: PGlite;
const today = madridToday();

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(`
    set session_replication_role = replica;
    insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('till', 1, true, 't'), ('till', 2, true, 't');
    update public.shops set closed_weekdays = '{}', closed_weekdays_since = date '${today}' - 400;
    insert into public.shop_weekly_closings (shop_id, from_day, weekdays) select id, date '${today}' - 400, '{}' from public.shops;
    insert into public.products (name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active) select 'P' || lpad(g::text, 3, '0'), 'Fruta', 10000, 2, true from generate_series(1, 120) g;
    create temp table p as select id, row_number() over (order by name) - 1 as n from public.products;
    create temp table d as select g as n, (date '${today}' - 365 + g::int) as day, ((date '${today}' - 365 + g::int)::timestamp at time zone 'Europe/Madrid') as t0 from generate_series(0, 365) g;
    -- 26 lines a day, a third of the crates in each shop.
    insert into public.invoices (id, source, invoice_date, status, created_at) select md5('i' || d.n)::uuid, 'manual', d.day, 'published', d.t0 + interval '8 hours' from d;
    insert into public.invoice_lines (id, invoice_id, product_id, crates_bought, crates_unloaded, total_weight_grams, cost_per_kg, final_retail_price_per_kg, status, created_at, published_at)
    select md5('l' || d.n || '-' || p.n)::uuid, md5('i' || d.n)::uuid, p.id, 6, 6, 60000, 1, 2, 'published', d.t0 + interval '8 hours', d.t0 + interval '8 hours' from d join p on (p.n + d.n * 26) % 120 < 26;
    insert into public.unloading_events (id, invoice_line_id, shop_id, confirmed_crates, created_at, posted_to_ledger_at)
    select md5(l.id::text || s)::uuid, l.id, s, 2, l.created_at, l.created_at from public.invoice_lines l cross join generate_series(1, 3) s;
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at, happened_at)
    select e.shop_id, l.product_id, 20000, 'unloading', e.id, e.created_at, e.created_at from public.unloading_events e join public.invoice_lines l on l.id = e.invoice_line_id;
    -- Shops 1 and 2: 100 tickets a day of 3 lines.
    insert into public.sales (id, shop_id, total_amount, payment_method, created_at, received_at)
    select md5('s' || d.n || '-' || s || '-' || t)::uuid, s, 3, 'cash', x.at, x.at from d cross join generate_series(1, 2) s cross join generate_series(0, 99) t cross join lateral (select d.t0 + interval '9 hours' + make_interval(secs => t * 400) as at) x where x.at < now();
    insert into public.sale_items (id, sale_id, product_id, grams_sold, price_per_kg_snapshot, line_total, created_at, list_price_per_kg)
    select md5(x.id::text || i)::uuid, x.id, p.id, 500, 2, 1, x.created_at, 2 from (select s.*, row_number() over () as rn from public.sales s) x cross join generate_series(0, 2) i join p on p.n = (x.rn * 7 + i * 41) % 120;
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at, happened_at)
    select s.shop_id, i.product_id, -500, 'sale', i.id, s.created_at, s.created_at from public.sales s join public.sale_items i on i.sale_id = s.id;
    -- Shop 3: a total a night, 8 counts, and it closes.
    insert into public.scale_bookings (id, shop_id, day_from, day_to, has_products, made_at) select md5('b' || d.n)::uuid, 3, d.day, d.day, false, d.t0 + interval '21 hours' from d where d.day < date '${today}';
    insert into public.scale_reports (id, booking_id, scale_no, printed_total, was_reset) select md5('r' || d.n)::uuid, md5('b' || d.n)::uuid, 1, 600, true from d where d.day < date '${today}';
    insert into public.shop_closings (shop_id, day, finished_at) select 3, d.day, d.t0 + interval '21 hours' from d where d.day < date '${today}';
    insert into public.stock_counts (id, event_id, shop_id, product_id, counted_at, closing_day, grams)
    select md5('c' || d.n || '-' || p.n)::uuid, md5('ce' || d.n)::uuid, 3, p.id, d.t0 + interval '20 hours', d.day, 5000 from d join p on (p.n + d.n * 8) % 120 < 8 where d.day < date '${today}';
    -- A price a day of 26 products; Shop 3 and Shop 2 confirm them every morning.
    delete from public.product_prices;
    insert into public.product_prices (product_id, valid_from, price_per_kg, source) select p.id, d.t0 + interval '7 hours', case when d.n % 3 = 0 then 2 else 2 + (d.n % 5) / 10.0 end, 'publish' from d join p on (p.n + d.n * 26) % 120 < 26 where d.t0 + interval '7 hours' < now() order by d.n;
    update public.products q set current_retail_price_per_kg = (select h.price_per_kg from public.product_prices h where h.product_id = q.id order by h.valid_from desc, h.id desc limit 1);
    insert into public.scale_prices_set (event_id, shop_id, product_id, set_at, price_per_kg)
    select md5('e' || h.valid_from || s)::uuid, s, h.product_id, h.valid_from + interval '1 hour', h.price_per_kg from public.product_prices h cross join generate_series(2, 3) s;
    insert into public.purchase_orders (market_day, budget, budget_set) select d.day, 600, true from d;
    insert into public.purchase_order_lines (market_day, product_id, crates, written_at) select d.day, p.id, 3, d.t0 from d cross join p;
    set session_replication_role = origin;
    select private.rebuild_stock_levels();
    analyze;
  `);
}, 300_000);
afterAll(() => db.close());

/** The middle one of three. */
async function took(expression: string, params: unknown[] = []): Promise<number> {
  const times: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    await value(db, `length((${expression})::text)`, params);
    times.push(performance.now() - started);
  }
  return times.sort((a, b) => a - b)[1];
}

it("answers in time, for a shop with tickets, for one without any and for one that never confirmed", { timeout: 300_000 }, async () => {
  const all: Record<string, number> = {};
  const measure = async (when: string) => {
    for (const shop of [1, 3]) all[`poll of Shop ${shop}, ${when}`] = await took("public.till_snapshot($1::smallint)", [shop]);
    all[`day close, ${when}`] = await took("public.day_close($1)", [addDays(today, -1)]);
    all[`stock_history, ${when}`] = await took("public.stock_history($1, $2)", [addDays(today, -14), today]);
  };
  await measure("now");
  all.scale_price_status = await took("public.scale_price_status()");
  all.buying_inputs = await took("public.buying_inputs($1)", [addDays(today, 1)]);
  all["one line of the order"] = await took("public.save_purchase_order($1, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('product_id', (select min(id::text) from public.products), 'crates', 2, 'written_at', now()))))", [today]);
  if (process.env.TIMES) {
    // As release 2 answered on the same rows.
    for (const file of migrationFiles().filter((f) => f >= "supabase/migrations/202612307" && f < "supabase/migrations/20261231")) await db.exec(readSql(file));
    await measure("release 2");
    for (const file of migrationFiles()) await db.exec(readSql(file));
    console.log(Object.entries(all).map(([what, ms]) => `${what}: ${Math.round(ms)} ms`).join("\n"));
  }
  // Shop 1 has counted its drawer every evening and one of its two tablets is silent, with the owner's answer about it; the till
  // of Shop 3 went on and off ten times, and sold in five of them.
  await db.exec(`
    set session_replication_role = replica;
    update public.sales set device_id = case when created_at < now() - interval '2 days' and right(id::text, 1) < '8' then 'B' else 'A' end where shop_id = 1;
    insert into public.till_devices (shop_id, device_id, seen_at, owner_used, owner_at) values (1, 'A', now(), null, null), (1, 'B', now() - interval '2 days', false, now());
    insert into public.cash_counts (id, shop_id, day, counted_at, made_at, card_total, bizum_by_tickets, opening_filled, counted, float_left, device_id)
    select md5('k' || d.n)::uuid, 1, d.day, d.t0 + interval '21 hours', d.t0 + interval '21 hours', 0, true, true, 100, 100, 'A' from d where d.day < date '${today}';
    insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_by, changed_at)
    select 'till', 3, g % 2 = 0, g % 2 = 1, 't', now() - make_interval(days => 300 - g * 10) from generate_series(1, 20) g;
    insert into public.sales (id, shop_id, total_amount, payment_method, created_at, received_at) select md5('x' || g)::uuid, 3, 3, 'cash', x.at, x.at from generate_series(1, 20, 4) g cross join lateral (select now() - make_interval(days => 299 - g * 10) as at) x;
    update public.scale_list_start set installed_at = now() - interval '360 days';
    set session_replication_role = origin;
    analyze;
  `);
  await measure("with a silent tablet and a till on and off");
  if (process.env.TIMES) console.log(Object.entries(all).filter(([what]) => what.endsWith("on and off")).map(([what, ms]) => `${what}: ${Math.round(ms)} ms`).join("\n"));
  for (const shop of [1, 3]) expect(all[`poll of Shop ${shop}, with a silent tablet and a till on and off`], `poll of Shop ${shop}`).toBeLessThan(LIMIT_MS.poll);
  for (const shop of [1, 3]) expect(all[`poll of Shop ${shop}, now`], `poll of Shop ${shop}`).toBeLessThan(LIMIT_MS.poll);
  expect(all["day close, now"]).toBeLessThan(LIMIT_MS.close);
  expect(all["stock_history, now"]).toBeLessThan(LIMIT_MS.history);
  expect(all.scale_price_status).toBeLessThan(LIMIT_MS.status);
  expect(all.buying_inputs).toBeLessThan(LIMIT_MS.buying);
});
