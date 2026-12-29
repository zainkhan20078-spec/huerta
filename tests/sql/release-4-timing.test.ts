import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { addDays, madridToday } from "@/lib/time";
import { createTestDb, migrationFiles, readSql, recordSale, submitEntry, value } from "./helpers";

/**
 * A year of trade with packaged goods in it: 120 products by weight and 40 by unit, 200 tickets a day of 2 weighed lines and 2
 * of units, a price a week of each packaged one, offers switched now and then, and Shop 3 on its scale with every product
 * typed one day in seven. What the tills ask for every 30 seconds, all of them at once; the close, buying, a ticket and the
 * scale's products. The limits leave a wide margin for a loaded machine. TIMES=1 prints them beside release 3.
 */
const LIMIT_MS = { poll: 2_500, sale: 400, close: 4_000, buying: 3_000, products: 4_000 };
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
    insert into public.products (name, category_bracket, sold_by, units_per_case, min_units, unit_price, offer_units, offer_price, iva_percent, current_retail_price_per_kg, is_active)
    select 'U' || lpad(g::text, 3, '0'), 'Envasados', 'unit', 12, 6, 1.5, 2, 2.8, 21, 0, true from generate_series(1, 40) g;
    create temp table p as select id, sold_by, row_number() over (partition by sold_by order by name) - 1 as n from public.products;
    create temp table d as select g as n, (date '${today}' - 365 + g::int) as day, ((date '${today}' - 365 + g::int)::timestamp at time zone 'Europe/Madrid') as t0 from generate_series(0, 365) g;
    insert into public.product_prices (product_id, valid_from, price_per_kg, source) select id, (select min(t0) from d), 2, 'publish' from p where sold_by = 'weight';
    insert into public.product_prices (product_id, valid_from, unit_price, offer_units, offer_price, source)
    select p.id, d.t0 + interval '7 hours', 1.5, 2, 2.5 + (d.n / 7 % 4) / 10.0, 'offer' from d join p on p.sold_by = 'unit' and (p.n + d.n) % 7 = 0 where d.t0 + interval '7 hours' < now() order by d.n;
    insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_by, changed_at) select 'offers', null, d.n / 30 % 2 = 0, d.n / 30 % 2 = 1, 't', d.t0 + interval '6 hours' from d where d.n % 30 = 0 and d.n between 30 and 330;
    insert into public.invoices (id, source, invoice_date, status, created_at) select md5('i' || d.n)::uuid, 'manual', d.day, 'published', d.t0 + interval '8 hours' from d;
    insert into public.invoice_lines (id, invoice_id, product_id, crates_bought, crates_unloaded, total_weight_grams, cost_per_kg, final_retail_price_per_kg, sold_by, units_per_case, line_amount, cost_per_unit, final_unit_price, iva_percent, status, created_at, published_at)
    select md5('l' || d.n || p.id)::uuid, md5('i' || d.n)::uuid, p.id, 6, 6, case when p.sold_by = 'weight' then 60000 end, case when p.sold_by = 'weight' then 1 end, case when p.sold_by = 'weight' then 2 end,
           p.sold_by, case when p.sold_by = 'unit' then 12 end, case when p.sold_by = 'unit' then 72 end, case when p.sold_by = 'unit' then 1 end, case when p.sold_by = 'unit' then 1.5 end, 4, 'published', d.t0 + interval '8 hours', d.t0 + interval '8 hours'
      from d join p on (p.n + d.n * 26) % 120 < 26;
    insert into public.unloading_events (id, invoice_line_id, shop_id, confirmed_crates, created_at, posted_to_ledger_at)
    select md5(l.id::text || s)::uuid, l.id, s, 2, l.created_at, l.created_at from public.invoice_lines l cross join generate_series(1, 3) s;
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, created_at, happened_at)
    select e.shop_id, l.product_id, case when l.sold_by = 'weight' then 20000 end, case when l.sold_by = 'unit' then 24 end, 'unloading', e.id, e.created_at, e.created_at from public.unloading_events e join public.invoice_lines l on l.id = e.invoice_line_id;
    insert into public.sales (id, shop_id, total_amount, payment_method, created_at, received_at)
    select md5('s' || d.n || '-' || s || '-' || t)::uuid, s, 8, 'cash', x.at, x.at from d cross join generate_series(1, 2) s cross join generate_series(0, 99) t cross join lateral (select d.t0 + interval '9 hours' + make_interval(secs => t * 400) as at) x where x.at < now();
    create temp table sold as select s.*, row_number() over () as rn from public.sales s;
    insert into public.sale_items (id, sale_id, product_id, grams_sold, price_per_kg_snapshot, line_total, created_at, list_price_per_kg)
    select md5(x.id::text || i)::uuid, x.id, p.id, 500, 2, 1, x.created_at, 2 from sold x cross join generate_series(0, 1) i join p on p.sold_by = 'weight' and p.n = (x.rn * 7 + i * 41) % 120;
    insert into public.sale_items (id, sale_id, product_id, units_sold, unit_price_snapshot, offer_units, offer_price, line_total, created_at, list_line_total)
    select md5(x.id::text || 'u' || i)::uuid, x.id, p.id, 2, 1.5, 2, 2.8, 2.8, x.created_at, case when x.rn % 50 = 0 then 3 else 2.8 end from sold x cross join generate_series(0, 1) i join p on p.sold_by = 'unit' and p.n = (x.rn * 3 + i * 17) % 40;
    -- Shop 3: a total a night, and every product one day in seven.
    insert into public.scale_bookings (id, shop_id, day_from, day_to, has_products, made_at) select md5('b' || d.n)::uuid, 3, d.day, d.day, d.n % 7 = 0, d.t0 + interval '21 hours' from d where d.day < date '${today}' - 1;
    insert into public.scale_reports (id, booking_id, scale_no, printed_total, was_reset, printed_articles, printed_amount) select md5('r' || d.n)::uuid, md5('b' || d.n)::uuid, 1, 320, true, case when d.n % 7 = 0 then 160 end, case when d.n % 7 = 0 then 320 end from d where d.day < date '${today}' - 1;
    insert into public.scale_report_rows (id, report_id, line_no, code, product_id, grams, units, amount, list_price_per_kg, list_line_total)
    select md5('w' || d.n || p.id)::uuid, md5('r' || d.n)::uuid, p.n + case p.sold_by when 'unit' then 121 else 1 end, p.n::text || p.sold_by, p.id, case when p.sold_by = 'weight' then 1000 end, case when p.sold_by = 'unit' then 2 end, 2,
           case when p.sold_by = 'weight' then case when p.n % 5 = 0 then 2.2 else 2 end end, case when p.sold_by = 'unit' then 2 end from d cross join p where d.n % 7 = 0 and d.day < date '${today}' - 1;
    insert into public.scale_codes (shop_id, code, product_id) select 3, n::text || sold_by, id from p;
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, created_at, happened_at)
    select s.shop_id, i.product_id, -i.grams_sold, -i.units_sold, 'sale'::public.movement_type, i.id, s.created_at, s.created_at from public.sales s join public.sale_items i on i.sale_id = s.id
    union all select 3, w.product_id, -w.grams, -w.units, 'sale'::public.movement_type, w.id, b.made_at, private.start_of_business(b.day_to) from public.scale_report_rows w join public.scale_reports r on r.id = w.report_id join public.scale_bookings b on b.id = r.booking_id;
    set session_replication_role = origin;
    select private.rebuild_stock_levels();
    analyze;
  `);
}, 300_000);
afterAll(() => db.close());

async function took(run: () => Promise<unknown>): Promise<number> {
  const times: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    await run();
    times.push(performance.now() - started);
  }
  return times.sort((a, b) => a - b)[1];
}
const text = (expression: string, params: unknown[] = []) => () => value(db, `length((${expression})::text)`, params);

it("answers in time with a year of packaged goods behind it", { timeout: 300_000 }, async () => {
  const all: Record<string, number> = {};
  const [weighed, unit] = await Promise.all(["weight", "unit"].map((by) => value<string[]>(db, "(select array_agg(id::text order by name) from public.products where sold_by = $1)", [by])));
  const measure = async (when: string) => {
    for (const shop of [1, 2, 3]) all[`poll ${shop}, ${when}`] = await took(text("public.till_snapshot($1::smallint)", [shop]));
    // A day whose scale has its products, a fifth of them away from the list.
    const known = await value<string>(db, "(select max(day_to)::text from public.scale_bookings where has_products and replaced_at is null)");
    all[`day close, ${when}`] = await took(text("public.day_close($1)", [known]));
    all[`buying, ${when}`] = await took(text("public.buying_inputs($1)", [addDays(today, 1)]));
    all[`ticket, ${when}`] = await took(() => recordSale(db, { shopId: 1, items: [{ product_id: weighed[0], grams_sold: 500, price_per_kg: 2 }, ...unit.slice(0, 9).map((id) => ({ product_id: id, units_sold: 3, unit_price: 1.5, offer_units: 2, offer_price: 2.8 }))] }));
  };
  await measure("now");
  const evening = addDays(today, -1);
  const list = [...weighed.map((id, i) => ({ code: `${i}weight`, product_id: id, grams: 1000, amount: 2 })), ...unit.map((id, i) => ({ code: `${i}unit`, product_id: id, units: 2, amount: 2.8 }))];
  const total = 240 + 112;
  let standing: string | undefined;
  all.products = await took(async () => {
    standing = (await submitEntry(db, "scale_sales", 3, evening, { day_from: evening, scales: [{ scale_no: 1, printed_total: total, was_reset: true, products: { articles: list.length, grams: 120_000, amount: total, rows: list } }], ...(standing ? { replaces: standing } : {}), answers: { skipped_day: "only_today", includes_previous: "only_today", much_higher: "yes" } }, { actor: "owner" })).event_id;
  });
  if (process.env.TIMES) {
    for (const file of migrationFiles().filter((f) => f >= "supabase/migrations/20261229000200" && f < "supabase/migrations/2027")) await db.exec(readSql(file));
    await db.exec("alter table public.products drop constraint products_unit_category_check");
    await measure("release 3");
    console.log(Object.entries(all).map(([what, ms]) => `${what}: ${Math.round(ms)} ms`).join("\n"));
  }
  for (const shop of [1, 2, 3]) expect(all[`poll ${shop}, now`], `poll of Shop ${shop}`).toBeLessThan(LIMIT_MS.poll);
  expect(all["day close, now"]).toBeLessThan(LIMIT_MS.close);
  expect(all["buying, now"]).toBeLessThan(LIMIT_MS.buying);
  expect(all["ticket, now"]).toBeLessThan(LIMIT_MS.sale);
  expect(all.products).toBeLessThan(LIMIT_MS.products);
});
