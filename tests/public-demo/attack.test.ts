import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { DemoShop } from "@/lib/public-demo/engine";
import { Browser, closeAll, NOON, open, read, sql } from "./harness";

/**
 * One server, many strangers. An independent review attacked the public demo (28 December 2026);
 * this is what it broke, or came close to breaking, in the database that all visitors share.
 */

afterAll(closeAll);
// These ask a demo shop thousands of things and count what comes back. None is a measure of speed: on a busy machine they take
// minutes, and a minute's limit says nothing about the shop.
vi.setConfig({ testTimeout: 300_000 });
afterEach(() => vi.restoreAllMocks());

const database = (shop: DemoShop) => (shop as unknown as { pg: PGlite }).pg;
const orange = async (shop: DemoShop) => (await read<{ id: string }[]>(new Browser().client(shop).from("products").select("id").eq("name", "Naranja")))[0].id;
const productsOf = async (shop: DemoShop) => (await read<{ id: string }[]>(new Browser().client(shop).from("products").select("id").eq("is_active", true).eq("sold_by", "weight").order("name"))).map((p) => p.id);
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
    for (const body of ["", "{", "[]", "null"]) await expect(shop.request({ ...broken, readBody: () => Promise.resolve(body) }, "", "")).rejects.toThrow();
    await expect(shop.request({ ...broken, readBody: () => Promise.reject(new Error("the visitor hung up")) }, "", "")).rejects.toThrow("hung up");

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
describe("a night without customers", () => {
  it("does not let the memory of one open transaction grow with every request", async () => {
    // The shops are closed, so nothing new comes in that would end it. 8 KB for each request filled 2 GB in a quarter of an hour.
    const shop = await open(Date.parse("2027-01-23T23:00:00Z"));
    const held = async () => (await sql<{ mb: number }>(shop, "select coalesce(sum(total_bytes), 0)::float8 / 1048576 as mb from pg_backend_memory_contexts where name = 'CurTransactionContext'"))[0].mb;
    const visitor = new Browser();
    let most = 0;
    for (let i = 0; i < 3_000; i++) {
      await look(visitor, shop);
      if (i % 250 === 0) most = Math.max(most, await held());
    }
    expect(most).toBeLessThan(10);
  });
});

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

  it("turns nobody away because the machine is slow", async () => {
    // One visitor's page asks for many things at once. An earlier limit in seconds refused some of them on a busy laptop.
    const shop = await open();
    await look(new Browser(), shop);
    const pg = database(shop);
    const query = pg.query.bind(pg);
    vi.spyOn(pg, "query").mockImplementation(async (text, ...rest) => {
      if (text.includes("shops")) await new Promise((resolve) => setTimeout(resolve, 200));
      return query(text, ...rest);
    });
    const visitor = new Browser();
    expect(await Promise.all(Array.from({ length: 16 }, async () => (await ask(visitor, shop)).error))).toEqual(Array.from({ length: 16 }, () => null));
  });

  it("gives everybody a turn, however much one of them asks for", async () => {
    let clock = NOON;
    const shop = await open(() => ++clock);
    const products = await productsOf(shop);
    /** Who was answered, in turns: several answers in a row for the same copy of the shop count once. */
    const turns: string[] = [];
    const answered = (who: string) => void (turns.at(-1) === who || turns.push(who));
    const attacker = "203.0.113.66";
    const heavy: Browser[] = [];
    for (let i = 0; i < 4; i++) {
      const browser = new Browser(attacker);
      for (let k = 0; k < 20; k++) await sell(browser, shop, products.slice(k, k + 3));
      heavy.push(browser);
    }
    const visitor = new Browser("198.51.100.7");
    await sell(visitor, shop, [products[0]]);

    const flood = Array.from({ length: 160 }, (_, i) => ask(i % 2 ? new Browser(attacker) : heavy[(i / 2) % 4], shop).then(() => answered(i % 2 ? "attacker with nothing" : `attacker's list ${(i / 2) % 4}`)));
    await Promise.all([...flood, ask(visitor, shop).then(({ error }) => answered(error ? error.code : "visitor")), ask(new Browser("192.0.2.9"), shop).then(({ error }) => answered(error ? error.code : "newcomer"))]);
    // Behind one turn of the attacker's at most, though all five kinds of request were there first.
    const before = turns.slice(0, Math.max(turns.indexOf("visitor"), turns.indexOf("newcomer")));
    expect(turns).toEqual(expect.arrayContaining(["visitor", "newcomer"]));
    expect(before.filter((who) => who.startsWith("attacker")).length).toBeLessThanOrEqual(1);
  });

  it("does not let addresses nobody has seen before go first for ever", async () => {
    const shop = await open();
    await look(new Browser(), shop);
    const pg = database(shop);
    const query = pg.query.bind(pg);
    vi.spyOn(pg, "query").mockImplementation(async (text, ...rest) => {
      if (text.includes("shops")) await new Promise((resolve) => setTimeout(resolve, 15));
      return query(text, ...rest);
    });
    const order: string[] = [];
    /** Each from an address of its own, as somebody sends them who changes it every time. */
    const strangers = (count: number, net: string) => Array.from({ length: count }, (_, i) => ask(new Browser(`${net}.${i}`), shop).then(() => order.push("stranger")));
    const visitor = new Browser("198.51.100.7");
    const [first, early] = [ask(visitor, shop), strangers(20, "203.0.113")];
    await first;
    await vi.waitFor(() => expect(order.length).toBeGreaterThan(4), { interval: 5 });
    // The visitor is inside already. Everybody after this line comes later.
    const again = ask(visitor, shop).then(() => order.push("visitor"));
    await Promise.all([...early, again, ...strangers(60, "192.0.2")]);
    expect(order.slice(order.indexOf("visitor") + 1).length).toBeGreaterThanOrEqual(60);
  });

  it("refuses at once what is too much, and only to whoever asks for most", async () => {
    const shop = await open();
    await look(new Browser(), shop);
    const asked = performance.now();
    const refusedAfter: number[] = [];
    const flood = Array.from({ length: 1_500 }, async () => {
      const { error } = await ask(new Browser("203.0.113.66"), shop);
      if (error?.code === "DEMO_BUSY") refusedAfter.push(performance.now() - asked);
      return error?.code ?? "served";
    });
    const others = Array.from({ length: 20 }, async (_, i) => (await ask(new Browser(`198.51.100.${i}`), shop)).error);
    expect(await Promise.all(others)).toEqual(others.map(() => null));
    const answers = await Promise.all(flood);
    expect(new Set(answers)).toEqual(new Set(["served", "DEMO_BUSY"]));
    expect(answers.filter((code) => code === "DEMO_BUSY").length).toBeGreaterThan(1_000);
    // Refused on arrival, not after waiting: before even half of what was served.
    const total = performance.now() - asked;
    expect(refusedAfter.sort((x, y) => x - y)[Math.floor(refusedAfter.length / 2)]).toBeLessThan(total);
    expect(await look(new Browser("203.0.113.66"), shop)).toHaveLength(3);
  });
});
