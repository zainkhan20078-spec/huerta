import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, madridToday } from "@/lib/time";
import { call, count, daysAgo, delivery, drawer, move, ago, paidOut, poll, product, publish, sale, silentTablet, till } from "./actors";
import { createServerDb, serverAvailable, type TestServer } from "./server";

/**
 * What the planner thinks of the queries behind each key, in a new database, whose small tables have no statistics (and never
 * get any: autovacuum looks at a table after 50 changes, and there are three shops). From a cost of 100 000 on a server with JIT
 * compiles a query each time it is asked, which took longer than all the rest: PostgreSQL 15 of CI has it, the builds for
 * Windows and PGlite do not, so no clock on a laptop shows it. The cost is the same everywhere.
 */
const DEAR = 100_000;
const available = await serverAvailable();

describe.skipIf(!available)("the plans of what a shop does all day", () => {
  let server: TestServer;
  let db: pg.Client;
  const plans: { cost: number; what: string }[] = [];

  beforeAll(async () => {
    server = await createServerDb();
    db = new pg.Client({ connectionString: server.url });
    await db.connect();
    db.on("notice", (notice) => {
      const plan = /plan:\s*Query Text: ([\s\S]*?)\n[^\n]*?\(cost=[\d.]+\.\.([\d.]+)/.exec(notice.message ?? "");
      const where = /function (\S+?)\(/.exec(notice.where ?? "")?.[1] ?? "no function";
      if (plan) plans.push({ cost: Number(plan[2]), what: `${where}: ${plan[1].replace(/\s+/g, " ").slice(0, 90)}` });
    });
  });
  afterAll(async () => {
    await db?.end();
    await server?.drop();
  });

  it("no connection of this database compiles its queries", async () => {
    expect((await db.query("show jit")).rows).toEqual([{ jit: "off" }]);
  });

  it("none is dear enough to be compiled where that is on", async () => {
    const tomato = await product(db, `Tomate ${randomUUID()}`);
    await publish(db, [await delivery(db, tomato, [1, 2, 3])]);
    await silentTablet(db, 1, tomato);
    await db.query("load 'auto_explain'");
    for (const setting of ["auto_explain.log_min_duration = 0", "auto_explain.log_nested_statements = on", "auto_explain.log_level = notice", "client_min_messages = notice"]) await db.query(`set ${setting}`);
    const [today, evening] = [madridToday(), daysAgo(0)];
    const keys: Record<string, () => Promise<unknown>> = {
      sale: () => sale(db, 1, tomato, 1_000, ago(20)),
      drawer: () => drawer(db, 1, false),
      "sale after a count": () => sale(db, 1, tomato, 1_000, ago(20)),
      "money out": () => paidOut(db, 1, 5),
      "shelf count": () => count(db, 1, tomato, 30_000, ago(5)),
      transfer: () => move(db, 1, tomato, -1_000),
      "a tablet's word": () => db.query("select public.till_seen(1::smallint, 'B', now(), '{}')"),
      "a tablet's poll": () => till(db, 1),
      "the old poll": () => poll(db),
      "the drawer of a month": () => call(db, "public.cash_days(1::smallint, $1::date, $2::date)", [addDays(evening, -30), evening]),
      "what was typed in it": () => call(db, "public.typed_against_tickets(1::smallint, $1::date, $2::date)", [addDays(evening, -30), evening]),
      Cierre: () => call(db, "public.day_close($1::date)", [today]),
      "the evening of every shop": () => call(db, "public.closing_overview($1::date)", [evening]),
      Resumen: () => call(db, "public.shop_day_sales($1::date, $2::date)", [addDays(today, -7), today]),
      "products of a day": () => call(db, "public.product_day_sales($1::date)", [today]),
      Compra: () => call(db, "public.buying_inputs($1::date)", [addDays(today, 1)]),
      "is the stock current": () => call(db, "public.stock_currency($1::date)", [today]),
    };
    const dear: string[] = [];
    for (const [key, press] of Object.entries(keys)) {
      plans.length = 0;
      await press();
      expect(plans.length, `plans seen of: ${key}`).toBeGreaterThan(0);
      dear.push(...new Set(plans.filter((p) => p.cost >= DEAR).map((p) => `${key}, cost ${Math.round(p.cost)}, ${p.what}`)));
    }
    expect(dear).toEqual([]);
  });
});
