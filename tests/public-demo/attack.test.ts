import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { DemoShop } from "@/lib/public-demo/engine";
import { Browser, closeAll, NOON, open, read, sql } from "./harness";

/**
 * One server, many strangers. An independent review attacked the public demo (28 December 2026);
 * this is what it broke, or came close to breaking, in the database that all visitors share.
 */

afterAll(closeAll);
afterEach(() => vi.restoreAllMocks());

const database = (shop: DemoShop) => (shop as unknown as { pg: PGlite }).pg;
const orange = async (shop: DemoShop) => (await read<{ id: string }[]>(new Browser().client(shop).from("products").select("id").eq("name", "Naranja")))[0].id;
const productsOf = async (shop: DemoShop) => (await read<{ id: string }[]>(new Browser().client(shop).from("products").select("id").eq("is_active", true).order("name"))).map((p) => p.id);
const ask = (browser: Browser, shop: DemoShop) => browser.client(shop).from("shops").select("id");
const look = (browser: Browser, shop: DemoShop) => read(ask(browser, shop));

async function sell(browser: Browser, shop: DemoShop, products: readonly string[], grams = 500): Promise<void> {
  const items = products.map((product_id) => ({ product_id, grams_sold: grams, price_per_kg: 1.5 }));
  await read(browser.client(shop).rpc("record_sale", { p_shop_id: 1, p_payment_method: "cash", p_items: items, p_sale_id: crypto.randomUUID() }));
}

/** A visitor whose copy of the shop takes long to open. */
async function busyVisitor(shop: DemoShop, products: readonly string[], sales = 30): Promise<Browser> {
  const browser = new Browser();
  for (let i = 0; i < sales; i++) await sell(browser, shop, products.slice(i, i + 3));
  return browser;
}

describe("a database that breaks", () => {
  it("never shows one visitor's change to another, whichever step it breaks at", async () => {
    let clock = NOON;
    const shop = await open(() => ++clock);
    const product = await orange(shop);
    const stock = async (browser: Browser) =>
      (await read<{ rows: { shop_id: number; product_id: string; remaining_grams: number }[] }>(browser.client(shop).rpc("inventory_snapshot"))).rows.find((r) => r.shop_id === 1 && r.product_id === product)!.remaining_grams;
    const untouched = await stock(new Browser());
    const pg = database(shop);
    const [query, exec] = [pg.query.bind(pg), pg.exec.bind(pg)];

    let step = 0;
    for (let reached = true; reached; ) {
      step++;
      // Both have changed nothing yet, so the copy that is open is the one they share.
      expect(await stock(new Browser())).toBe(untouched);
      let calls = 0;
      const breaks = () => ++calls === step;
      vi.spyOn(pg, "query").mockImplementation((text, ...rest) => (breaks() ? Promise.reject(new Error("Postgres broke")) : query(text, ...rest)));
      vi.spyOn(pg, "exec").mockImplementation((text, ...rest) => (breaks() ? Promise.reject(new Error("Postgres broke")) : exec(text, ...rest)));
      const [, his] = await Promise.allSettled([sell(new Browser(), shop, [product], 777), stock(new Browser())]);
      vi.restoreAllMocks();
      reached = calls >= step;

      if (his.status === "fulfilled") expect([step, his.value]).toEqual([step, untouched]);
      expect([step, await stock(new Browser())]).toEqual([step, untouched]);
      // The clock and the ids of the change that broke must not stay behind for everybody.
      expect([step, (await sql<{ v: string }>(shop, "select coalesce(current_setting('demo.now', true), '') || coalesce(current_setting('demo.seed', true), '') as v"))[0].v]).toEqual([step, ""]);
    }
    expect(step).toBeGreaterThan(12);
  });
});

describe("a visitor who sends rubbish", () => {
  const RUBBISH = ["\u0000", "a\u0000b", "\ud800", "€".repeat(5_000), "'; drop table public.sales; --"];

  it("never makes the server take its database for broken", async () => {
    let clock = NOON;
    const shop = await open(() => ++clock);
    const product = await orange(shop);
    const statuses = new Set<number>();
    const answer = async (query: PromiseLike<{ status: number }>) => statuses.add((await query).status);
    for (const text of RUBBISH) {
      const client = new Browser().client(shop);
      const items = [{ product_id: product, grams_sold: 500, price_per_kg: 1.5 }];
      await answer(client.rpc("record_sale", { p_shop_id: 1, p_payment_method: "cash", p_items: items, p_sale_id: crypto.randomUUID(), p_device_id: text }));
      await answer(client.rpc("record_sale", { p_shop_id: 1, p_payment_method: "cash", p_items: text, p_sale_id: text }));
      await answer(client.rpc("record_sale", { p_shop_id: 1e300, p_payment_method: "cash", p_items: [{ ...items[0], grams_sold: 1e300 }], p_sale_id: crypto.randomUUID() }));
      await answer(client.rpc("record_spoilage", { p_shop_id: 1, p_product_id: product, p_grams: -1, p_note: text }));
      await answer(client.rpc("approve_stock_transfer", { p_transfer_id: text }));
      await answer(client.rpc("no_such_function", { text }));
      await answer(client.from("products").select("id").eq("name", text));
      await answer(client.from("products").select(text.slice(0, 200)));
      await answer(client.from("products").insert({ name: text }));
    }
    const broken = { method: "POST", segments: ["rpc", "record_sale"], url: new URL("http://demo.invalid/rest/v1/rpc/record_sale"), headers: new Headers(), role: "service_role" as const };
    for (const body of ["", "{", "[]", "null"]) await expect(shop.request({ ...broken, readBody: () => Promise.resolve(body) }, "")).rejects.toThrow();
    await expect(shop.request({ ...broken, readBody: () => Promise.reject(new Error("the visitor hung up")) }, "")).rejects.toThrow("hung up");

    expect([...statuses].filter((status) => status >= 500)).toEqual([]);
    const later = performance.now() + 60_000;
    vi.spyOn(performance, "now").mockReturnValue(later);
    expect(shop.isOver).toBe(false);
  });
});

describe("a server that runs for long", () => {
  it("clears away what undone changes leave behind", async () => {
    let clock = NOON;
    const shop = await open(() => ++clock);
    const products = await productsOf(shop);
    const visitor = new Browser();
    for (let i = 0; i < 5; i++) await sell(visitor, shop, Array.from({ length: 200 }, (_, k) => products[(i + k) % products.length]), 5);
    /** The database's log and its tables, in MB. */
    const size = async () => (await sql<{ mb: number }>(shop, "select ((select sum(size) from pg_ls_waldir()) + pg_database_size(current_database()))::float8 / 1048576 as mb"))[0].mb;
    const before = await size();
    for (let i = 0; i < 80; i++) {
      await look(visitor, shop);
      await look(new Browser(), shop);
    }
    expect((await size()) - before).toBeLessThan(25);
  });
});

// A slow machine may tell some of them that it is busy, so these count and compare; they do not time.
describe("many visitors at once", () => {
  it("lets a visitor with little to apply go before those with a lot", async () => {
    let clock = NOON;
    const shop = await open(() => ++clock);
    const products = await productsOf(shop);
    const others: Browser[] = [];
    for (let i = 0; i < 8; i++) others.push(await busyVisitor(shop, products));
    const answered: string[] = [];
    const answer = async (who: string, browser: Browser) => {
      const { error } = await ask(browser, shop);
      answered.push(error ? `${who}: ${error.code}` : who);
    };
    await Promise.all([...others.map((browser) => answer("busy visitor", browser)), answer("newcomer", new Browser())]);
    expect(answered.indexOf("newcomer")).toBeLessThanOrEqual(1);
  });

  it("goes on with everything else while a queue is worked off", async () => {
    let clock = NOON;
    const shop = await open(() => ++clock);
    const products = await productsOf(shop);
    const others: Browser[] = [];
    for (let i = 0; i < 5; i++) others.push(await busyVisitor(shop, products));
    // The database shares its thread with the web server: how long can that do nothing else?
    let [last, longest, beats, beating] = [performance.now(), 0, 0, true];
    const beat = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      beats++;
      if (beating) setImmediate(beat);
    };
    setImmediate(beat);
    const started = performance.now();
    await Promise.all(Array.from({ length: 20 }, (_, i) => ask(others[i % 5], shop)));
    const total = performance.now() - started;
    beating = false;
    // Without a pause it would be shut out once, for the whole queue.
    expect(beats).toBeGreaterThan(5);
    expect(longest).toBeLessThan(total / 2);
  });

  it("says that it is busy instead of letting anybody wait for seconds", async () => {
    const shop = await open();
    await look(new Browser(), shop);
    const pg = database(shop);
    const query = pg.query.bind(pg);
    vi.spyOn(pg, "query").mockImplementation(async (text, ...rest) => {
      if (text.includes('from public."shops"') || text.includes("from public.shops")) await new Promise((resolve) => setTimeout(resolve, 300));
      return query(text, ...rest);
    });
    const started = performance.now();
    const answers = await Promise.all(
      Array.from({ length: 16 }, async () => {
        const { error } = await new Browser().client(shop).from("shops").select("id");
        return { code: error?.code ?? "served", ms: performance.now() - started };
      }),
    );
    expect(new Set(answers.map((a) => a.code))).toEqual(new Set(["served", "DEMO_BUSY"]));
    // One after the other they would take 4.8 s.
    expect(Math.max(...answers.map((a) => a.ms))).toBeLessThan(3_500);
  });

  it("refuses at once when a flood has filled the queue, and serves again right after it", async () => {
    const shop = await open();
    const answers = await Promise.all(Array.from({ length: 1_500 }, () => new Browser().client(shop).from("shops").select("id")));
    expect(answers.filter((a) => a.error?.code === "DEMO_BUSY").length).toBeGreaterThan(100);
    expect(answers.filter((a) => a.error === null).length).toBeGreaterThan(100);
    expect(await look(new Browser(), shop)).toHaveLength(3);
  });
});
