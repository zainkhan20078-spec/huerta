import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ago, approveTransfer, broken, call, count, delivery, forgetRestarts, lockShops, move, parts, poll, product, publish, requestTransfer, restart, sale, stock, story, voidCount, voidWaste, waste } from "./actors";
import { createServerDb, serverAvailable, type Session, type TestServer } from "./server";

/**
 * The stock ledger with several connections at once, on a real server. Each case puts the
 * connections in the one order in which a wrong lock order would deadlock or a count would miss a
 * sale, and checks with pg_stat_activity that they really wait. The rules are in docs/DATABASE.md,
 * "Locking".
 */

const available = await serverAvailable();

describe.skipIf(!available)("several connections at once", () => {
  let server: TestServer;
  let db: Session;
  let a: Session;
  let b: Session;
  let c: Session;
  let tomato: string;

  beforeAll(async () => {
    server = await createServerDb();
    db = server.db;
    [a, b, c] = [await server.open(), await server.open(), await server.open()];
    await db.query(`create function private.apply_ping(p_event public.till_events) returns jsonb language sql volatile security definer set search_path = '' as $$ select p_event.payload $$`);
  });
  afterAll(() => server?.drop());

  beforeEach(async () => {
    await forgetRestarts(db);
    tomato = await product(db, `Tomate ${randomUUID()}`);
    await publish(db, [await delivery(db, tomato, [1, 1, 1, 1, 1])]);
    expect(await stock(db, 1, tomato)).toBe(50_000);
  });
  // A failed case must not leave its transaction open for the next one.
  afterEach(async () => {
    await Promise.all([a, b, c].map((s) => s.rollback()));
    expect(await broken(db)).toEqual([]);
  });

  it("a sale from before a count that arrives while the count is being written leaves what was counted", async () => {
    await a.begin();
    await count(a, 1, tomato, 36_000, ago(10));
    const late = sale(b, 1, tomato, 3_000, ago(20));
    await b.waits();
    await a.commit();
    await late;
    expect(await stock(db, 1, tomato)).toBe(36_000);
  });

  it("a count that arrives while an earlier sale is being written waits for it and still stands", async () => {
    await a.begin();
    await sale(a, 1, tomato, 3_000, ago(20));
    const counted = count(b, 1, tomato, 36_000, ago(10));
    await b.waits();
    await a.commit();
    await counted;
    expect(await stock(db, 1, tomato)).toBe(36_000);
  });

  it("starting a shop from nothing waits for a sale being written, and takes it along", async () => {
    await a.begin();
    await sale(a, 1, tomato, 3_000, ago(1));
    const restarted = restart(b, 1);
    await b.waits();
    await a.commit();
    await restarted;
    expect(await stock(db, 1, tomato)).toBe(0);
  });

  it("two deliveries priced at once, left in opposite orders in the same shops, do not deadlock", async () => {
    const other = await product(db, `Pera ${randomUUID()}`);
    const [forward, backward] = [await delivery(db, tomato, [1, 2]), await delivery(db, other, [2, 1])];
    // Both queue behind this one. The first to queue gets Shop 1; were the other already holding
    // Shop 2, each would then want what the other has.
    await c.begin();
    await lockShops(c, [1]);
    const first = publish(a, [forward]);
    await a.waits();
    const second = publish(b, [backward]);
    await b.waits();
    await c.commit();
    expect((await Promise.all([first, second])).map((r) => r.published.length)).toEqual([1, 1]);
    expect(await stock(db, 2, other)).toBe(10_000);
  });

  it("two transfers in opposite directions, each in its own transaction, go through one after the other", async () => {
    const [there, back] = [await requestTransfer(db, 1, 2, tomato), await requestTransfer(db, 2, 1, tomato)];
    await Promise.all([a, b, c].map((s) => s.begin()));
    await lockShops(c, [1]);
    const first = approveTransfer(a, there);
    await a.waits();
    const second = approveTransfer(b, back);
    await b.waits();
    await c.commit();
    await first;
    // Approved and not committed: the other still waits, and must not hold Shop 2 meanwhile.
    await b.waits();
    await a.commit();
    await second;
    await b.commit();
    expect([await stock(db, 1, tomato), await stock(db, 2, tomato)]).toEqual([50_000, 0]);
  });

  describe("two transactions that write the same two shops in opposite order", () => {
    it("deadlock when neither takes its shops first: these tests do see one", async () => {
      const failure = (written: Promise<unknown>) => written.then(() => null, (err: { code?: string }) => err.code);
      await a.begin();
      await b.begin();
      await move(a, 1, tomato, -1_000);
      await move(b, 2, tomato, -1_000);
      const first = failure(move(a, 2, tomato, 1_000));
      await a.waits();
      const second = failure(move(b, 1, tomato, 1_000));
      // The server ends one of the two, and the other goes on.
      expect([await first, await second].filter((code) => code !== null)).toEqual(["40P01"]);
    });

    it("do not when each takes them first, in whatever order it names them", async () => {
      const write = async (session: Session, from: number, to: number) => {
        await lockShops(session, [from, to]);
        await move(session, from, tomato, -1_000);
        await move(session, to, tomato, 1_000);
        await session.commit();
      };
      await Promise.all([a, b, c].map((s) => s.begin()));
      await lockShops(c, [1]);
      const first = write(a, 1, 2);
      await a.waits();
      // Had it taken Shop 2 already, the first would want that and it would want Shop 1.
      const second = write(b, 2, 1);
      await b.waits();
      await c.commit();
      await Promise.all([first, second]);
      expect([await stock(db, 1, tomato), await stock(db, 2, tomato)]).toEqual([50_000, 0]);
    });
  });

  describe("a count, a sale and a tablet asking for the stock do not deadlock: the table is locked before the shop", () => {
    /** a writes a count of five minutes ago while b's sale and then c's question wait. */
    async function allThree(productId: string, soldAt: string) {
      await a.begin();
      await lockShops(a, [1]);
      const sold = sale(b, 1, productId, 1_000, soldAt);
      await b.waits();
      const asked = poll(c);
      await c.waits();
      // Were the table not ours yet, this would wait for the tablet, which waits for the sale, which waits for us.
      await count(a, 1, productId, 20_000, ago(5));
      await a.commit();
      await Promise.all([sold, asked]);
    }

    it("and what was counted stands, less the sale made after it", async () => {
      await allThree(tomato, ago(1));
      expect(await parts(db, 1, tomato), await story(db, 1, tomato)).toEqual({ delivered: 50_000, counted: -30_000, takenBack: 0, sold: -1_000, stock: 19_000 });
    });

    it("and where the shop was restarted after that count, the restart takes the count's row back", async () => {
      await restart(db, 1);
      const pear = await product(db, `Pera ${randomUUID()}`);
      await publish(db, [await delivery(db, pear, [1, 1, 1, 1, 1])]);
      await allThree(pear, ago(0));
      expect(await parts(db, 1, pear), await story(db, 1, pear)).toEqual({ delivered: 50_000, counted: -30_000, takenBack: 30_000, sold: -1_000, stock: 49_000 });
    });
  });

  it("a delivery being priced does not hold up a sale of the same product in another shop", async () => {
    const line = await delivery(db, tomato, [2]);
    await a.begin();
    await publish(a, [line]);
    await b.query("set statement_timeout = '3s'");
    await sale(b, 1, tomato, 500, ago(0));
    await b.query("reset statement_timeout");
    await a.commit();
    expect([await stock(db, 1, tomato), await stock(db, 2, tomato)]).toEqual([49_500, 10_000]);
  });

  describe("the same entry delivered twice at the same moment", () => {
    const submit = (session: Session, event: object) => call<{ duplicate: boolean; result: unknown }>(session, "public.submit_till_event($1::jsonb)", [JSON.stringify(event)]);
    const entry = () => ({ event_id: randomUUID(), kind: "ping", shop_id: 1, day: new Date().toLocaleDateString("sv", { timeZone: "Europe/Madrid" }), occurred_at: ago(0), actor: "staff", payload: { n: 1 } });

    it("is applied once, and both get the same answer", async () => {
      const event = entry();
      await a.begin();
      const first = await submit(a, event);
      const second = submit(b, event);
      await b.waits();
      await a.commit();
      expect(await second).toEqual({ ...first, duplicate: true });
    });

    it("is applied by the second when the first fails half way", async () => {
      const event = entry();
      await a.begin();
      await submit(a, event);
      const second = submit(b, event);
      await b.waits();
      await a.rollback();
      expect(await second).toMatchObject({ duplicate: false });
    });
  });

  it("the ledger refuses any other isolation level: after waiting it would read an old picture", async () => {
    expect((await db.query<{ level: string }>("select current_setting('default_transaction_isolation') as level")).rows[0].level).toBe("read committed");
    await a.query("begin isolation level repeatable read");
    await expect(sale(a, 1, tomato, 100, ago(0))).rejects.toThrow(/READ COMMITTED/);
  });

  it("stays right under random load from eight connections, with no deadlock and no slow sales", { timeout: 180_000 }, async () => {
    const products = [tomato, await product(db, `Uva ${randomUUID()}`), await product(db, `Kiwi ${randomUUID()}`)];
    for (const p of products) await publish(db, [await delivery(db, p, [1, 2, 3, 1, 2, 3])]);
    const wasted: string[] = [];
    const counted: string[] = [];
    const failures: string[] = [];
    const saleTimes: number[] = [];
    const any = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

    const worker = async (session: Session) => {
      for (let i = 0; i < 60; i += 1) {
        const [shop, p, grams, at] = [any([1, 2, 3]), any(products), 1 + Math.floor(Math.random() * 3_000), ago(Math.random() * 600)];
        const id = randomUUID();
        try {
          const op = Math.random();
          if (op < 0.4) {
            const start = performance.now();
            await sale(session, shop, p, grams, at);
            saleTimes.push(performance.now() - start);
          } else if (op < 0.5) {
            await waste(session, shop, p, grams, at, id);
            wasted.push(id);
          } else if (op < 0.55 && wasted.length > 0) await voidWaste(session, any(wasted));
          else if (op < 0.7) {
            await count(session, shop, p, grams * 4, at, id);
            counted.push(id);
          } else if (op < 0.75 && counted.length > 0) await voidCount(session, any(counted));
          else if (op < 0.82) await publish(session, [await delivery(session, p, any([[1, 2], [2, 1], [3, 1], [2, 3, 1]]))]);
          else if (op < 0.89) await approveTransfer(session, await requestTransfer(session, shop, (shop % 3) + 1, p));
          else if (op < 0.91) await restart(session, shop);
          else await poll(session);
        } catch (err) {
          failures.push(err instanceof Error ? err.message : String(err));
        }
      }
    };
    await Promise.all((await Promise.all(Array.from({ length: 8 }, () => server.open()))).map(worker));
    expect(failures).toEqual([]);

    saleTimes.sort((x, y) => x - y);
    const p95 = saleTimes[Math.floor(saleTimes.length * 0.95)];
    console.info(`${saleTimes.length} sales under load: median ${saleTimes[Math.floor(saleTimes.length / 2)].toFixed(0)} ms, 95 % under ${p95.toFixed(0)} ms`);
    // Generous, for a shared runner: a sale that waits for a whole deadlock timeout (1 s) shows.
    expect(p95).toBeLessThan(1_000);
  });
});
