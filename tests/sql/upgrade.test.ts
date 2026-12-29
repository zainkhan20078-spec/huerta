import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationFiles, one, readSql, rows, SQL_FILES } from "./helpers";

/**
 * A shop that is already selling installs a new version: the migrations it does not have yet run on
 * its own data. Nothing it had may change: no stored row, no figure it is shown, no till that sells.
 */

/** The migrations on the main branch. A release adds the ones it publishes. */
const PUBLISHED = [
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
];

/** Deliberate changes to existing data: holidays a new version adds to the calendar. None since the last one. */
const NEW_HOLIDAYS: readonly string[] = [];

type Row = Record<string, unknown>;
interface Picture {
  tables: Record<string, Row[]>;
  figures: Record<string, Row[]>;
}

let db: PGlite;
let before: Picture;
let after: Picture;

/** What `now` says of everything `old` has: a new version may add a key or a column to an answer, never change one. */
function asBefore(old: unknown, now: unknown): unknown {
  if (typeof old !== "object" || old === null || old instanceof Date || typeof now !== "object" || now === null) return now;
  return Object.fromEntries(Object.entries(old).map(([key, value]) => [key, asBefore(value, Reflect.get(now, key))]));
}

/** Every row of every table the published version has, and every figure it answers. */
async function picture(tables: Record<string, string[]>): Promise<Picture> {
  const stored: Picture["tables"] = {};
  for (const [table, columns] of Object.entries(tables)) {
    const list = columns.map((c) => `"${c}"`).join(", ");
    stored[table] = await rows<Row>(db, `select ${list} from public."${table}" t order by t::text`);
    // By content, whatever new columns a row has got.
    stored[table].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  const days = "(select d::date as day from generate_series(current_date - 9, current_date + 1, interval '1 day') d) days";
  const queries: Record<string, string> = {
    stock: "select shop_id, product_id, remaining_grams from public.v_shop_live_inventory order by 1, 2",
    // The till's poll, without the newest row number.
    till: "select r from jsonb_array_elements(public.inventory_snapshot() -> 'rows') r order by (r ->> 'shop_id')::int, r ->> 'product_id'",
    "sales per shop and day": "select * from public.daily_shop_sales(current_date - 9, current_date + 1) order by 1, 2",
    "sales view": "select * from public.v_daily_shop_sales order by 1, 2",
    "nightly report": `select days.day, r.* from ${days}, public.report_sales_by_product_shop(days.day) r order by days.day, r::text`,
    waste: `select days.day, r.* from ${days}, public.daily_spoilage(days.day) r order by days.day, r::text`,
    "prices that differ": `select days.day, r.* from ${days}, public.daily_price_mismatches(days.day) r order by days.day, r::text`,
    "buying advice": `select days.day, r.* from ${days}, public.forecast_inputs(days.day) r where days.day >= current_date order by days.day, r::text`,
  };
  const figures: Picture["figures"] = {};
  for (const [name, sql] of Object.entries(queries)) figures[name] = await rows<Row>(db, sql);
  return { tables: stored, figures };
}

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(readSql("supabase/local-stubs.sql"));
  for (const file of PUBLISHED) await db.exec(readSql(file));
  // A week of trade, and then what a shop does in a day, through the published functions.
  await db.exec(readSql(SQL_FILES.seed));
  const { p, q } = await one<{ p: string; q: string }>(db, "select min(id::text) as p, max(id::text) as q from public.products where is_active and current_retail_price_per_kg > 0");
  await db.exec(`
    select public.record_sale(1::smallint, 'cash', jsonb_build_array(jsonb_build_object('product_id', '${p}', 'grams_sold', 1230, 'price_per_kg', 1.99)));
    select public.record_sale(2::smallint, 'card', jsonb_build_array(jsonb_build_object('product_id', '${q}', 'grams_sold', 90000, 'price_per_kg', 2.49)));
    select public.record_spoilage(gen_random_uuid(), 3::smallint, '${p}', 350, 'golpeada');
    select public.approve_stock_transfer((public.request_stock_transfer(1::smallint, 3::smallint, '${p}', 1, 'Caja') -> 'transfer' ->> 'id')::uuid);
    select public.request_stock_transfer(2::smallint, 1::smallint, '${p}', 1, 'Caja');
  `);
  const columns = await rows<{ table: string; columns: string[] }>(
    db,
    `select c.table_name as table, array_agg(c.column_name::text order by c.ordinal_position) as columns
       from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE' group by 1 order by 1`,
  );
  const tables = Object.fromEntries(columns.map((c) => [c.table, c.columns]));
  before = await picture(tables);
  for (const file of migrationFiles().filter((f) => !PUBLISHED.includes(f))) await db.exec(readSql(file));
  after = await picture(tables);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("an update of a shop that already sells", () => {
  it("has something to lose", () => {
    expect(before.tables.sales.length).toBeGreaterThan(25);
    for (const [name, figure] of Object.entries(before.figures)) expect([name, figure.length > 0]).toEqual([name, true]);
    // Sold more than was entered: the recorded stock below zero stays as it is, too.
    expect(before.figures.stock.some((r) => Number(r.remaining_grams) < 0)).toBe(true);
  });

  it("keeps every row, and adds only new holidays", () => {
    for (const [table, stored] of Object.entries(before.tables)) {
      if (table === "calendar_events") continue;
      expect([table, after.tables[table]]).toEqual([table, stored]);
    }
    const known = new Set(before.tables.calendar_events.map((r) => JSON.stringify(r)));
    const now = after.tables.calendar_events.map((r) => JSON.stringify(r));
    expect([...known].filter((r) => !now.includes(r))).toEqual([]);
    const added = after.tables.calendar_events.filter((r) => !known.has(JSON.stringify(r)));
    expect(added.map((r) => (r.event_date instanceof Date ? r.event_date.toISOString().slice(0, 10) : String(r.event_date)))).toEqual(NEW_HOLIDAYS);
  });

  it("shows every figure as before", () => {
    for (const [name, figure] of Object.entries(before.figures)) {
      expect([name, after.figures[name].length]).toEqual([name, figure.length]);
      expect([name, figure.map((r, i) => asBefore(r, after.figures[name][i]))]).toEqual([name, figure]);
    }
  });

  it("keeps every till as it was, and goes on selling to the gram", async () => {
    // As the seed has them: Shop 3 sells on its scale.
    const tills = await rows<{ shop_id: number; enabled: boolean }>(db, "select shop_id, enabled from public.feature_settings where key = 'till' order by shop_id");
    expect(tills).toEqual([1, 2, 3].map((shop_id) => ({ shop_id, enabled: shop_id !== 3 })));
    const { product_id, remaining_grams } = await one<{ product_id: string; remaining_grams: number }>(db, "select product_id, remaining_grams::int from public.v_shop_live_inventory where shop_id = 1 and remaining_grams > 1000 order by product_id limit 1");
    await db.exec(`select public.record_sale(1::smallint, 'cash', jsonb_build_array(jsonb_build_object('product_id', '${product_id}', 'grams_sold', 735, 'price_per_kg', 1)))`);
    const left = await one<{ remaining_grams: number }>(db, `select remaining_grams::int from public.v_shop_live_inventory where shop_id = 1 and product_id = '${product_id}'`);
    expect(left.remaining_grams).toBe(remaining_grams - 735);
  });
});
