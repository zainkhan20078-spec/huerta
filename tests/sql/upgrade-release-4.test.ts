import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ProductSchema } from "@/lib/contracts";
import { addDays, madridToday } from "@/lib/time";
import { createTestDb, migrationFiles, readSql, recordSale, rows, submitEntry, value } from "./helpers";

/**
 * A shop with release 3 on it, in the middle of its day, gets release 4: a week of trade, counts, scale totals, an order,
 * confirmed prices and drafts waiting. Nothing stored changes and every answer is as before, but for the keys it gained. Two
 * products no screen could have made, one weighed in "Envasados" and one by unit outside it, must not stop the migration.
 */
const FIRST_NEW_FILE = "supabase/migrations/20270102";
const today = madridToday();
let db: PGlite;
let before: Record<string, unknown>;
let odd: { weighed: string; unit: string };

/** Every row of every table by the columns release 3 had, and what the screens read. */
async function picture(columns: { table: string; list: string }[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const { table, list } of columns) out[table] = (await rows(db, `select ${list} from public."${table}"`)).map((r) => JSON.stringify(r)).sort();
  for (const [name, expression] of Object.entries({
    "poll of Shop 1": "(public.till_snapshot(1::smallint) - 'server_time')",
    "poll of Shop 3": "(public.till_snapshot(3::smallint) - 'server_time')",
    "day close": `(select jsonb_agg(public.day_close(d::date)) from generate_series(date '${addDays(today, -8)}', date '${today}', interval '1 day') d)`,
    "shop days": `public.shop_day_sales('${addDays(today, -8)}', '${today}')`,
    "price book": "public.price_book()",
    "what buying rests on": `public.buying_inputs('${addDays(today, 1)}')`,
    "stock history": `public.stock_history('${addDays(today, -8)}', '${today}')`,
    "prices for the scale": "public.scale_price_status()",
    counts: `public.day_counts('${addDays(today, -8)}', '${today}')`,
    evenings: `public.closing_overview('${addDays(today, -1)}')`,
  })) out[name] = await value(db, expression);
  return out;
}

/** What `now` says of everything `old` has. Lists keep their length. */
function asBefore(old: unknown, now: unknown): unknown {
  if (typeof old !== "object" || old === null || typeof now !== "object" || now === null) return now;
  if (Array.isArray(old)) return Array.isArray(now) && now.length === old.length ? old.map((o, i) => asBefore(o, now[i])) : now;
  return Object.fromEntries(Object.entries(old).map(([key, v]) => [key, asBefore(v, Reflect.get(now, key))]));
}

let columns: { table: string; list: string }[];
beforeAll(async () => {
  db = await createTestDb({ seed: true, files: migrationFiles().filter((f) => f < FIRST_NEW_FILE) });
  const products = await rows<{ id: string; price: number }>(db, "select id, current_retail_price_per_kg::float8 as price from public.products where is_active and sold_by = 'weight' order by name limit 3");
  await recordSale(db, { shopId: 1, items: products.map((p) => ({ product_id: p.id, grams_sold: 730, price_per_kg: p.price })) });
  await db.query("select public.set_product_price($1, '{\"price_per_kg\": 3.21}')", [products[0].id]);
  await submitEntry(db, "counts", 2, today, { context: "anytime", items: [{ id: randomUUID(), product_id: products[1].id, counted_at: new Date().toISOString(), grams: 4000 }] });
  await submitEntry(db, "waste", 1, today, { product_id: products[2].id, grams: 300, entry: "scale" });
  await db.query("select public.create_manual_item($1::jsonb)", [JSON.stringify({ product_name: "Miel a granel", category_bracket: "Otros", total_weight_grams: 5000, cost_per_kg: 4, final_retail_price_per_kg: 6, markup_percent: 35, is_promo: false, crates_by_shop: { 1: 1 } })]);
  // By direct calls only: no screen of release 3 sends either.
  odd = {
    weighed: (await value<{ product_id: string }>(db, "public.create_manual_item($1::jsonb)", [JSON.stringify({ product_name: "Aceituna suelta", category_bracket: "Envasados", total_weight_grams: 5000, cost_per_kg: 4, final_retail_price_per_kg: 6, markup_percent: 35, is_promo: false, crates_by_shop: { 1: 1 } })])).product_id,
    unit: (await value<{ lines: { product_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify({ supplier_name: "Bebidas Demo", lines: [{ normalized_product_name: "Agua 1,5 L", category_bracket: "Otros", crates_bought: 2, line_amount: 9, units_per_case: 6 }] })])).lines[0].product_id,
  };
  columns = await rows(db, `select c.table_name as table, string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) as list
     from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE' group by 1 order by 1`);
  // The two odd ones are put right by the migration: apart.
  before = await picture(columns.filter((c) => c.table !== "products"));
  before.products = await value(db, "(select jsonb_agg(to_jsonb(p) order by p.id) from public.products p where p.id <> all($1::uuid[]))", [Object.values(odd)]);
  for (const file of migrationFiles().filter((f) => f >= FIRST_NEW_FILE)) await db.exec(readSql(file));
}, 120_000);
afterAll(() => db?.close());

/** Of the two odd products only their category may differ. */
const settled = (x: unknown): unknown => JSON.parse(JSON.stringify(x, (key, v: unknown) => (key === "category_bracket" && (v === "Otros" || v === "Envasados") ? "?" : v)) ?? "null");

it("keeps every row and every answer", async () => {
  expect((before.sales as string[]).length).toBeGreaterThan(25);
  const after = await picture(columns.filter((c) => c.table !== "products"));
  after.products = await value(db, "(select jsonb_agg(to_jsonb(p) order by p.id) from public.products p where p.id <> all($1::uuid[]))", [Object.values(odd)]);
  for (const [name, old] of Object.entries(before)) expect([name, settled(asBefore(old, after[name]))]).toEqual([name, settled(old)]);
  expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
});

it("puts the two odd products where they belong, and what they are sold by stays", async () => {
  const got = await rows(db, "select id, sold_by, category_bracket as category from public.products where id = any($1::uuid[]) order by name", [Object.values(odd)]);
  expect(got).toEqual([{ id: odd.weighed, sold_by: "weight", category: "Otros" }, { id: odd.unit, sold_by: "unit", category: "Envasados" }]);
});

it("a page of release 3 goes on working: what it sends is taken, and what it reads it can read", async () => {
  const [p] = await rows<Record<string, unknown>>(db, "select id, name, category_bracket, image_url, default_crate_weight_grams, current_retail_price_per_kg, is_promo, is_active, updated_at::text as updated_at from public.products where is_active and sold_by = 'weight' order by name limit 1");
  expect(ProductSchema.safeParse(p).success).toBe(true);
  const { total_amount } = await recordSale(db, { shopId: 1, items: [{ product_id: String(p.id), grams_sold: 1000, price_per_kg: 2 }] });
  expect(total_amount).toBe(2);
  // Its drafts are published with what its screen sends: no key of the new ones.
  const [line] = await rows<{ id: string }>(db, "select l.id from public.invoice_lines l join public.products q on q.id = l.product_id where q.name = 'Miel a granel'");
  expect(await value(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify([{ invoice_line_id: line.id, markup_percent: 35, final_retail_price_per_kg: 6, is_promo: false, iva_percent: 10, price_was: null }])])).toMatchObject({ skipped: [] });
  await submitEntry(db, "scale_sales", 3, today, { day_from: today, scales: [{ scale_no: 1, printed_total: 600, was_reset: true }], answers: { skipped_day: "only_today", includes_previous: "only_today", repeat: "yes_today" } });
});
