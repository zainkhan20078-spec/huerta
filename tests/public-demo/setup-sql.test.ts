import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asRole, createProduct, createTestDb, expectPgError, migrationFiles, one, readSql, recordSale, rows, value } from "../sql/helpers";
import { NEW_PRODUCT } from "@/lib/demo/ai-fixtures";
import { CONFIRMED_SETUP as confirmed, count, FAKE_CRON, SHIPPED_SETUP as asShipped } from "./harness";

/** supabase/demo/setup.sql: the database half of the public demo (docs/PUBLIC_DEMO.md). */

const SEED = "supabase/seed.sql";

/** Would this migration statement empty a table? (`before truncate on …` triggers do not.) */
const wipes = (sql: string) => /\btruncate\s+(table\s+)?(only\s+)?(public\.|%)|public_demo|demo_tick|cron\.schedule/i.test(sql);

/** Kept by the nightly reset; every other table of `public` must be in its truncate list. */
const KEPT = ["calendar_events", "public_demo_state", "shops"];

interface Tick {
  status: string;
  sales?: number;
  deliveries?: number;
  caught_up?: boolean;
}

async function freshDemo(): Promise<PGlite> {
  const db = await createTestDb();
  await db.exec(FAKE_CRON);
  await db.exec(confirmed);
  return db;
}

/** A script that fails leaves its `begin` open: close it before going on. */
async function refused(db: PGlite, sql: string, message: RegExp): Promise<void> {
  await expectPgError(db.exec(sql), message);
  await db.exec("rollback");
}

const tick = (db: PGlite, max = 150) => value<Tick>(db, "public.public_demo_tick($1)", [max]);
const reset = (db: PGlite) => value<string>(db, "public.public_demo_reset()");
const unthrottle = (db: PGlite) => db.exec("update public.public_demo_state set last_tick_at = null where id");

async function catchUp(db: PGlite): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await unthrottle(db);
    const result = await tick(db, 300);
    expect(result.status).toBe("ok");
    if (result.caught_up) return;
  }
  throw new Error("the simulation never caught up");
}

/** Simulated tickets of each shop on each of the 6 full days before today. */
function daysOfTrade(db: PGlite) {
  return rows<{ day: string; shop_id: number; n: number }>(
    db,
    `select (created_at at time zone 'Europe/Madrid')::date::text as day, shop_id, count(*)::int as n
       from public.sales
      where device_id = 'public-demo-sim'
        and (created_at at time zone 'Europe/Madrid')::date between (now() at time zone 'Europe/Madrid')::date - 6
                                                               and (now() at time zone 'Europe/Madrid')::date - 1
      group by 1, 2`,
  );
}

async function expectFullWeek(db: PGlite) {
  const trade = await daysOfTrade(db);
  // Every day for every shop, Sundays and holidays included, at a steady volume.
  expect(trade).toHaveLength(18);
  for (const day of trade) {
    expect(day.n).toBeGreaterThan(60);
    expect(day.n).toBeLessThan(130);
  }
}

describe("a real shop's database", () => {
  it("has no demo, wipe or reset function from the migrations", () => {
    expect(wipes("truncate public.sales cascade;")).toBe(true);
    expect(wipes("execute format('truncate table %I', t);")).toBe(true);
    expect(wipes("execute 'truncate ' || 'x'; truncate table only public.products;")).toBe(true);
    expect(wipes("create trigger x before truncate on public.inventory_ledger")).toBe(false);
    for (const file of migrationFiles()) expect([file, wipes(readSql(file))]).toEqual([file, false]);
  });

  it("is refused by setup.sql until the confirmation line is edited, even when empty", async () => {
    const db = await createTestDb();
    try {
      expect(confirmed).not.toBe(asShipped);
      await refused(db, asShipped, /DEMO_SETUP_REFUSED: edit the line/);
      expect(await value<boolean>(db, "to_regprocedure('public.public_demo_reset()') is null")).toBe(true);
    } finally {
      await db.close();
    }
  });

  it.each([
    ["a product", "insert into public.products (name) values ('x')"],
    ["a supplier", "insert into public.suppliers (name) values ('x')"],
    ["an invoice", "insert into public.invoices default values"],
    ["a sale", "insert into public.sales (shop_id, total_amount, payment_method) values (1, 1, 'cash')"],
    // Stock without its product: only the ledger guard can catch it.
    [
      "stock",
      "set session_replication_role = replica; insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type) values (1, gen_random_uuid(), 5, 'unloading'); set session_replication_role = origin",
    ],
  ])("is refused by setup.sql once it holds %s", async (_what, statement) => {
    const db = await createTestDb();
    try {
      await db.exec(statement);
      await refused(db, confirmed, /already has data/);
      expect(await value<boolean>(db, "to_regclass('public.public_demo_state') is null")).toBe(true);
    } finally {
      await db.close();
    }
  });

  it("keeps its product and sale when setup.sql was run by mistake and the reset job fires", async () => {
    const db = await freshDemo();
    try {
      // setup.sql itself wrote nothing.
      for (const table of ["products", "suppliers", "sales", "invoices", "inventory_ledger"]) expect(await count(db, table)).toBe(0);
      const productId = await createProduct(db, { name: "Producto real" });
      expect(await reset(db)).toBe("blocked");
      const { sale_id } = await recordSale(db, { shopId: 1, items: [{ product_id: productId, grams_sold: 1000, price_per_kg: 2 }], deviceId: "pos-real-till" });
      expect(await reset(db)).toBe("blocked");
      expect(await count(db, "products", `id = '${productId}'`)).toBe(1);
      expect(await count(db, "sales", `id = '${sale_id}'`)).toBe(1);
    } finally {
      await db.close();
    }
  });

  it.each(["pos-6f1c2b8e-real", null])("is never wiped once it has a sale from device %j, even after app activity", async (deviceId) => {
    const db = await freshDemo();
    try {
      await tick(db, 10);
      const productId = (await one<{ id: string }>(db, "select id from public.products where is_active limit 1")).id;
      await recordSale(db, { shopId: 1, items: [{ product_id: productId, grams_sold: 500, price_per_kg: 2 }], deviceId });
      const sales = await count(db, "sales");
      expect(await reset(db)).toBe("blocked");
      expect(await reset(db)).toBe("blocked");
      expect(await count(db, "sales")).toBe(sales);
      expect(await value<boolean>(db, "(select reset_blocked_at is not null from public.public_demo_state)")).toBe(true);
    } finally {
      await db.close();
    }
  });
});

describe("on the demo database", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await freshDemo();
  });
  afterAll(async () => {
    await db.close();
  });

  it("schedules the nightly reset", async () => {
    expect(await rows(db, "select * from cron.job")).toEqual([
      { jobname: "huerta-public-demo-reset", schedule: "0 2 * * *", command: "select public.public_demo_reset()" },
    ]);
  });

  it("takes no visitor write before the data is loaded", async () => {
    expect(await value<string>(db, "public.public_demo_allow_write('early')")).toBe("starting");
  });

  it("loads seed.sql, word for word, on the app's first call", async () => {
    const lf = (sql: string) => sql.replace(/\r\n/g, "\n");
    const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from) + from.length, text.indexOf(to)).trim();
    // If this fails, copy the new supabase/seed.sql into public_demo_seed().
    expect(between(lf(asShipped), "-- seed.sql: start\n", "-- seed.sql: end")).toBe(between(lf(readSql(SEED)), "\nbegin;\n", "\ncommit;"));

    const first = await tick(db, 40);
    expect(first).toMatchObject({ status: "ok", caught_up: false });
    expect(await count(db, "products")).toBe(24);
    // The limit is checked per time slot: at most one extra ticket per other shop.
    expect(first.sales).toBeGreaterThanOrEqual(40);
    expect(first.sales).toBeLessThanOrEqual(42);
  });

  it("catches up to a week of daily trade", async () => {
    await catchUp(db);
    await expectFullWeek(db);
    const sim = "device_id = 'public-demo-sim'";
    // All 7 weekdays, whatever day the test runs: the partial first day and today add up to one.
    expect(await value<number>(db, `(select count(distinct extract(isodow from created_at at time zone 'Europe/Madrid'))::int from public.sales where ${sim})`)).toBe(7);
    expect(await count(db, "sales", `${sim} and (created_at < now() - interval '7 days' or created_at > now())`)).toBe(0);
  });

  it("keeps stock positive with deliveries through the ledger, plus waste, drafts and transfers", async () => {
    const low = await rows(
      db,
      `select s.id, p.name from public.shops s cross join public.products p
        where p.is_active and coalesce((select sum(l.grams_delta) from public.inventory_ledger l
                                         where l.shop_id = s.id and l.product_id = p.id), 0) <= 0`,
    );
    expect(low).toEqual([]);
    expect(await count(db, "inventory_ledger", "movement_type = 'unloading'")).toBeGreaterThan(48);
    expect(await count(db, "inventory_ledger", "movement_type = 'spoilage'")).toBeGreaterThan(0);
    // The seed's draft, once published, is replaced by one of the simulator's.
    await db.exec(`select public.publish_invoice_lines((select jsonb_agg(jsonb_build_object('invoice_line_id', id, 'markup_percent', markup_percent,
      'final_retail_price_per_kg', final_retail_price_per_kg, 'is_promo', is_promo)) from public.invoice_lines where status = 'draft'))`);
    await unthrottle(db);
    await tick(db);
    expect(await count(db, "invoices", "invoice_number like 'DEMO-SIM-%'")).toBe(1);
    expect(await count(db, "invoice_lines", "status = 'draft'")).toBeGreaterThan(0);
    expect(await count(db, "stock_transfers", "status = 'pending'")).toBeGreaterThanOrEqual(2);
  });

  it("is rate limited once caught up", async () => {
    const before = await count(db, "sales");
    expect(await tick(db)).toEqual({ status: "throttled" });
    expect(await count(db, "sales")).toBe(before);
  });

  it("is idempotent, and never backfills more than 7 days", async () => {
    await db.exec("update public.public_demo_state set simulated_until = now() - interval '400 days' where id");
    const before = await count(db, "sales");
    await catchUp(db);
    // Only slots that opened since the last tick may be new.
    expect((await count(db, "sales")) - before).toBeLessThanOrEqual(3);
  });

  it("cannot be frozen by someone who takes ticket ids first", async () => {
    const other = await freshDemo();
    try {
      await other.exec("select public.public_demo_seed()");
      // Even knowing the salt (no visitor can read it), an id already taken is only skipped.
      // Every slot of the last day for shop 1 is taken by a sale in shop 2.
      await other.exec(`select public.record_sale(2::smallint, 'cash', jsonb_build_array(jsonb_build_object('product_id', p.id, 'grams_sold', 100, 'price_per_kg', 1)),
          md5(format('%s:1:%s', (select id_salt from public.public_demo_state), slot))::uuid, now(), 'public-demo-till')
        from (select id from public.products where is_active limit 1) p,
             generate_series((ceil(extract(epoch from now() - interval '1 day') / 240) * 240)::bigint, extract(epoch from now())::bigint, 240) as slot`);
      await other.exec("update public.public_demo_state set simulated_until = now() - interval '1 day' where id");
      await catchUp(other);
      expect(await count(other, "sales", "device_id = 'public-demo-sim' and shop_id = 1 and created_at > now() - interval '23 hours'")).toBe(0);
    } finally {
      await other.close();
    }
  });

  it("derives no ticket id from public facts", async () => {
    expect(
      await value<boolean>(
        db,
        "exists (select 1 from public.sales s where s.id = md5(format('public-demo:%s:%s', s.shop_id, extract(epoch from s.created_at)::bigint))::uuid)",
      ),
    ).toBe(false);
  });

  it("names the canned scan's new product in the foreign-data rule", () => {
    expect(asShipped).toContain(`lower(p.name) = '${NEW_PRODUCT.name.toLowerCase()}'`);
  });

  it("sells no line without a cost, from the first restored day on", async () => {
    const other = await freshDemo();
    try {
      await other.exec("select public.public_demo_tick(10)");
      await other.exec("select public.public_demo_reset()");
      expect(await count(other, "sale_items", "cost_per_kg_snapshot is null and sale_id in (select id from public.sales where device_id = 'public-demo-sim')")).toBe(0);
    } finally {
      await other.close();
    }
  });

  it("classifies every table as emptied by the reset, or kept", async () => {
    const list = /truncate table\s+([\s\S]*?)\s+restart identity/.exec(asShipped)![1];
    const emptied = [...list.matchAll(/public\.(\w+)/g)].map((m) => m[1]);
    const tables = (await rows<{ t: string }>(db, "select tablename as t from pg_tables where schemaname = 'public'")).map((r) => r.t);
    // A new migration's table fails here until it is listed in setup.sql or in KEPT.
    expect(tables.sort()).toEqual([...emptied, ...KEPT].sort());
  });

  it("leaves everybody else room when a few visitors use their whole hour", async () => {
    await db.exec("insert into public.public_demo_writes (client_key) select 'busy' || (g % 13) from generate_series(1, 1560) g");
    expect(await value<string>(db, "public.public_demo_allow_write('newcomer')")).toBe("ok");
    await db.exec("delete from public.public_demo_writes where true");
  });

  it("writes a warning into the job log when the reset is blocked", async () => {
    const other = await freshDemo();
    try {
      await other.exec("insert into public.products (name) values ('real')");
      const notices: string[] = [];
      const result = await other.query<{ r: string }>("select public.public_demo_reset() as r", [], { onNotice: (n) => notices.push(`${n.severity}: ${n.message}`) });
      expect(result.rows[0].r).toBe("blocked");
      expect(notices.join()).toMatch(/WARNING: public demo: reset blocked/);
    } finally {
      await other.close();
    }
  });

  it("takes its cost surcharge from the shared function only", () => {
    expect(asShipped).not.toContain("1.045");
    expect(asShipped).toContain("private.true_cost_per_kg(v_cost)");
  });

  it("limits each visitor, and everybody together", async () => {
    const allow = (key: string) => value<string>(db, "public.public_demo_allow_write($1)", [key]);
    for (let i = 0; i < 120; i++) expect(await allow("a")).toBe("ok");
    expect(await allow("a")).toBe("rate");
    expect(await allow("b")).toBe("ok");
    await db.exec("insert into public.public_demo_writes (client_key) select 'x' || g from generate_series(1, 6000) g");
    expect(await allow("c")).toBe("rate");
    await db.exec("delete from public.public_demo_writes where true");
  });

  it("refuses writes once the database holds too many rows", async () => {
    expect(await value<string>(db, "public.public_demo_allow_write('full', null, false, 100)")).toBe("full");
    expect(await value<string>(db, "public.public_demo_allow_write('full', null, false, 1000000)")).toBe("ok");
  });

  it("says which shop has too many transfer requests pending", async () => {
    await db.exec("update public.stock_transfers set status = 'rejected', resolved_at = now() where status = 'pending'");
    await db.exec(`insert into public.stock_transfers (from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, requested_by)
      select 2, 1, id, 1, 1000, 'Demo · test' from public.products order by name limit 5`);
    const allow = (shop: number) => value<string>(db, "public.public_demo_allow_write('t', $1::smallint)", [shop]);
    expect(await allow(1)).toBe("transfers");
    expect(await allow(3)).toBe("ok");
  });

  it("keeps a visitor's wrong PINs to that visitor when the global cap is skipped", async () => {
    const attempt = (key: string) => value<{ locked: string | null }>(db, "public.begin_pin_attempt($1, true)", [key]);
    for (let ip = 0; ip < 10; ip++) for (let i = 0; i < 5; i++) expect((await attempt(`ip${ip}`)).locked).toBeNull();
    expect((await attempt("ip0")).locked).toBe("client");
    expect((await attempt("someone-else")).locked).toBeNull();
  });

  it("is closed to the public API roles, and only the owner may seed, simulate or reset", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      const calls = ["public.public_demo_seed()", "public.public_demo_reset()", "public.public_demo_simulate(1)", "public.public_demo_foreign_data()"];
      if (role !== "service_role") {
        calls.push("public.public_demo_tick(1)", "public.public_demo_marker()", "public.public_demo_installed()", "public.public_demo_allow_write('k')");
      }
      for (const call of calls) {
        await expectPgError(asRole(db, role, null, (tx) => tx.query(`select ${call}`)), /permission denied/);
      }
      for (const table of ["public_demo_writes", "public_demo_state", "public_demo_own"]) {
        await expectPgError(asRole(db, role, null, (tx) => tx.query(`select * from public.${table}`)), /permission denied/);
      }
    }
  });

  it("refuses to reset without the marker", async () => {
    await db.transaction(async (tx) => {
      await tx.exec("delete from public.public_demo_state where true");
      await expectPgError(tx.query("select public.public_demo_reset()"), /DEMO_RESET_REFUSED/);
      await tx.rollback();
    });
  });

  it("resets, reseeds and refills the whole week in one go, then waits for the app", async () => {
    // A visitor's traces.
    await db.exec("update public.products set current_retail_price_per_kg = 59 where name = 'Naranja'");
    const productId = (await one<{ id: string }>(db, "select id from public.products where is_active limit 1")).id;
    await recordSale(db, { shopId: 1, items: [{ product_id: productId, grams_sold: 500, price_per_kg: 2 }], deviceId: "public-demo-till" });
    const calendar = await count(db, "calendar_events");

    expect(await reset(db)).toBe("reset");

    // No tick after the reset: the morning's first visitor already sees everything.
    await expectFullWeek(db);
    expect(await value<boolean>(db, "(select simulated_until > now() - interval '5 minutes' from public.public_demo_state)")).toBe(true);
    expect(await value<string>(db, "(select current_retail_price_per_kg::text from public.products where name = 'Naranja')")).toBe("1.79");
    expect(await count(db, "products")).toBe(24);
    expect(await count(db, "sales", "device_id = 'public-demo-till'")).toBe(0);
    expect(await count(db, "shops")).toBe(3);
    expect(await count(db, "calendar_events")).toBe(calendar);
    expect(await count(db, "public_demo_writes")).toBe(0);
    expect(await count(db, "auth_pin_attempts")).toBe(0);
    expect(await value<number>(db, "(select min(id)::int from public.inventory_ledger)")).toBe(1);
    await expectPgError(db.exec("truncate public.inventory_ledger"), /LEDGER_APPEND_ONLY/);

    // The reset's own batches are not app activity.
    const sales = await count(db, "sales");
    expect(await reset(db)).toBe("idle");
    expect(await count(db, "sales")).toBe(sales);
    await unthrottle(db);
    await tick(db);
    expect(await reset(db)).toBe("reset");
  });

  it("does nothing when nothing is on sale", async () => {
    await db.exec("update public.products set is_active = false where true; update public.public_demo_state set last_tick_at = null where true");
    expect(await tick(db)).toEqual({ status: "empty" });
  });
});
