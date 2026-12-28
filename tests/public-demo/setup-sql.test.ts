import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asRole, createProduct, createTestDb, expectPgError, migrationFiles, one, readSql, recordSale, rows, value } from "../sql/helpers";

/** supabase/demo/setup.sql: the database half of the public demo (docs/PUBLIC_DEMO.md). */

const SETUP = "supabase/demo/setup.sql";
const SEED = "supabase/seed.sql";

/** The file as shipped, and as the owner runs it after editing the confirmation line. */
const asShipped = readSql(SETUP);
const confirmed = asShipped.replace("'huerta.demo_confirmation', 'NO'", "'huerta.demo_confirmation', 'THIS IS THE DEMO PROJECT'");

/** pg_cron is not in PGlite: a stand-in that records what would be scheduled. */
const FAKE_CRON = `
  create schema cron;
  create table cron.job (jobname text primary key, schedule text, command text);
  create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as
    'insert into cron.job values (p_name, p_schedule, p_command)
       on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command;
     select 1::bigint';
`;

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
const count = async (db: PGlite, table: string, where = "true") =>
  (await one<{ n: number }>(db, `select count(*)::int as n from public.${table} where ${where}`)).n;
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
    for (const file of migrationFiles()) expect(readSql(file)).not.toMatch(/public_demo|demo_tick|truncate\s+table|cron\.schedule/i);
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

  it("is refused by setup.sql once it has a product, sales or stock", async () => {
    const db = await createTestDb();
    try {
      await createProduct(db, { name: "Producto real" });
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
      expect(await reset(db)).toBe("idle");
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

  it("cannot be frozen by a visitor who takes a ticket id first", async () => {
    // Even knowing the salt (no visitor can read it), an id already taken is only skipped.
    const slot = await one<{ id: string }>(
      db,
      `select md5(format('%s:%s:%s', (select id_salt from public.public_demo_state), 1, extract(epoch from s.created_at)::bigint))::uuid as id
         from public.sales s where s.shop_id = 1 and s.device_id = 'public-demo-sim' order by s.created_at desc limit 1`,
    );
    expect(await count(db, "sales", `id = '${slot.id}'`)).toBe(1);
    const guessable = await value<boolean>(
      db,
      `exists (select 1 from public.sales s where s.id = md5(format('public-demo:%s:%s', s.shop_id, extract(epoch from s.created_at)::bigint))::uuid)`,
    );
    expect(guessable).toBe(false);

    await db.exec("update public.public_demo_state set simulated_until = now() - interval '2 days', last_tick_at = null where id");
    await catchUp(db);
  });

  it("limits each visitor, and everybody together", async () => {
    const allow = (key: string) => value<string>(db, "public.public_demo_allow_write($1)", [key]);
    for (let i = 0; i < 120; i++) expect(await allow("a")).toBe("ok");
    expect(await allow("a")).toBe("rate");
    expect(await allow("b")).toBe("ok");
    await db.exec("insert into public.public_demo_writes (client_key) select 'x' || g from generate_series(1, 1500) g");
    expect(await allow("c")).toBe("rate");
    await db.exec("delete from public.public_demo_writes where true");
  });

  it("refuses writes once the database holds too many rows", async () => {
    expect(await value<string>(db, "public.public_demo_allow_write('full', null, 100)")).toBe("full");
    expect(await value<string>(db, "public.public_demo_allow_write('full', null, 1000000)")).toBe("ok");
  });

  it("caps the pending transfer requests of each shop", async () => {
    await db.exec(`insert into public.stock_transfers (from_shop_id, to_shop_id, product_id, crates_requested, grams_amount)
      select 2, 1, id, 1, 1000 from public.products order by name limit 5`);
    const allow = (shop: number) => value<string>(db, "public.public_demo_allow_write('t', $1::smallint)", [shop]);
    expect(await allow(1)).toBe("transfers");
    await db.exec("update public.stock_transfers set status = 'rejected', resolved_at = now() where to_shop_id = 3");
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
      const calls = ["public.public_demo_seed()", "public.public_demo_reset()", "public.public_demo_simulate(1)"];
      if (role !== "service_role") {
        calls.push("public.public_demo_tick(1)", "public.public_demo_marker()", "public.public_demo_allow_write('k')");
      }
      for (const call of calls) {
        await expectPgError(asRole(db, role, null, (tx) => tx.query(`select ${call}`)), /permission denied/);
      }
      for (const table of ["public_demo_writes", "public_demo_state"]) {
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
