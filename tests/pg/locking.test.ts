import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ago, answerSilent, approveTransfer, bookProducts, bookTotal, broken, byUnit, call, changePrice, cleanShops, count, daysAgo, delivery, drawer, entry, lockShops, minimum, move, notOpened, parts, poll, priceList, pricesSet, product, publish, publishUnits, requestTransfer, restart, sale, silentTablet, stock, story, till, voidCounts, voidTotal, voidWaste, waste, weighedDraft, writeLine, paidOut, verdicts } from "./actors";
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
    await cleanShops(db);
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

  it("two devices that write the same line of the order at once: what was written last stands, whoever goes first", async () => {
    for (const [first, second, stands] of [[{ crates: 7, minutes: 10 }, { crates: null, minutes: 5 }, []], [{ crates: null, minutes: 5 }, { crates: 7, minutes: 10 }, []], [{ crates: 4, minutes: 4 }, { crates: 9, minutes: 3 }, [9]]] as const) {
      await a.begin();
      await writeLine(a, tomato, first.crates, first.minutes);
      const other = writeLine(b, tomato, second.crates, second.minutes);
      await b.waits();
      await a.commit();
      expect((await other).lines.map((l) => l.crates)).toEqual([...stands]);
    }
  });

  it("prices confirmed while a new one is being published: nobody waits, and the new one is on the list", async () => {
    await pricesSet(db, tomato, 2);
    await a.begin();
    await changePrice(a, tomato, 3);
    await pricesSet(b, tomato, 2);
    expect(await priceList(b)).not.toContain(tomato);
    await a.commit();
    // Published before it was confirmed, and seen by nobody then.
    expect(await priceList(b)).toContain(tomato);
  });

  it("the owner's «Sí» while the tablet's «No» is being stored: one after the other, and his word stands on his count", async () => {
    await silentTablet(db, 1, tomato);
    const first = (await drawer(db, 1)).event_id;
    await a.begin();
    await drawer(a, 1, false);
    const answered = answerSilent(b, first, "used");
    await b.waits();
    await a.commit();
    await answered;
    expect(await call<string[]>(db, "(select coalesce(array_agg(x.device_id), '{}') from public.cash_counts k cross join lateral private.silent_tablets(k) x where k.id = $1::uuid)", [first])).toEqual(["B"]);
  });

  it("the tablet's «Sí» while the owner's «No» is being stored, and the other way round: they wait for each other, and his holds", async () => {
    for (const [ownerFirst, his, theirs] of [[true, "unused", true], [false, "unused", true], [true, "used", false], [false, "used", false]] as const) {
      await cleanShops(db);
      await silentTablet(db, 1, tomato);
      const first = (await drawer(db, 1)).event_id;
      const owner = (s: Session) => answerSilent(s, first, his);
      const shop = (s: Session) => drawer(s, 1, theirs);
      await a.begin();
      await (ownerFirst ? owner(a) : shop(a));
      const other = ownerFirst ? shop(b) : owner(b);
      await b.waits();
      await a.commit();
      await other;
      // On his count, and on the shop's own that was stored beside it.
      const waits = await call<boolean[]>(db, "(select array_agg(exists (select 1 from private.silent_tablets(k)) order by k.seq) from public.cash_counts k)");
      expect(waits, `${his}, ${ownerFirst ? "he" : "the shop"} first`).toEqual([his === "used", his === "used"]);
    }
  });

  it("two changes of one drawer at once, each blind to the other: the second waits at its end, and what is written last is what stands", async () => {
    await sale(db, 1, tomato, 10_000, ago(30));
    await drawer(db, 1);
    const before = await verdicts(db, 1);
    expect(before).toEqual({ written: [before.now], now: expect.stringMatching(/^short /) });
    for (const [first, second] of [
      [(s: Session) => paidOut(s, 1, 5), (s: Session) => paidOut(s, 1, 7)],
      [(s: Session) => paidOut(s, 1, 30), (s: Session) => sale(s, 1, tomato, 1_000, ago(20))],
      [(s: Session) => sale(s, 1, tomato, 2_000, ago(20)), (s: Session) => paidOut(s, 1, 9)],
    ]) {
      await a.begin();
      await b.begin();
      await first(a);
      await second(b);
      // As at its commit: its own is written, and the other's it cannot see.
      await a.query("set constraints all immediate");
      const other = b.commit();
      await b.waits();
      await a.commit();
      await other;
      const { written, now } = await verdicts(db, 1);
      expect(written.at(-1)).toBe(now);
      expect(new Set(written).size).toBe(written.length);
    }
  });

  it("sales, counts, polls and the owner's look at the same drawers from every side do not deadlock, and nothing is left unwritten", async () => {
    await silentTablet(db, 1, tomato);
    const first = (await drawer(db, 1)).event_id;
    const hands = [a, b, c, await server.open(), await server.open(), await server.open()];
    const work: ((s: Session, i: number) => Promise<unknown>)[] = [
      (s, i) => sale(s, 1, tomato, 100 + i, ago(20)),
      (s, i) => paidOut(s, 1, 1 + (i % 7)),
      (s, i) => drawer(s, 1, i % 2 === 0),
      (s) => s.query("select public.till_seen(1::smallint, 'B', now() - interval '10 minutes', '{}')"),
      (s, i) => answerSilent(s, first, Math.floor(i / 3) % 3 === 2 ? "used" : "unused"),
      (s) => call(s, "public.cash_days(1::smallint, $1::date, $1::date)", [daysAgo(0)]),
      (s) => count(s, 1, tomato, 30_000, ago(5)),
      (s) => till(s, 1),
    ];
    await Promise.all(hands.map(async (s, h) => {
      for (let i = 0; i < 25; i += 1) await work[(i * 3 + h * 5 + ((i * h) % 4)) % work.length](s, i);
    }));
    const { written, now } = await verdicts(db, 1);
    expect(written.length).toBeGreaterThan(5);
    expect(written.at(-1)).toBe(now);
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

  describe("two entries about the same thing at the same moment", () => {
    const [EVENING, BEFORE] = [daysAgo(1), daysAgo(2)];
    /** The code an entry was refused with. */
    const refused = (sent: Promise<unknown>) => sent.then(() => "stored", (err: { message: string }) => err.message);
    const takings = async (day: string) => (await db.query<{ r: number | null }>("select scale_amount::float8 as r from private.shop_days($1::date, $1::date) where shop_id = 3", [day])).rows[0].r;
    /** The second is sent while the first is stored and not committed yet. */
    async function overlap<A, B>(first: (s: Session) => Promise<A>, second: (s: Session) => Promise<B>): Promise<[A, B]> {
      await a.begin();
      const one = await first(a);
      const two = second(b);
      await b.waits();
      await a.commit();
      return [one, await two];
    }

    it("two totals of one evening: the second is asked whether it replaces the first", async () => {
      expect((await overlap((s) => bookTotal(s, 3, EVENING, 600), (s) => refused(bookTotal(s, 3, EVENING, 700))))[1]).toBe("ANSWER_NEEDED");
      expect(await takings(EVENING)).toBe(600);
    });

    it("a total put right while the next evening takes it off: that one takes the new one, or the correction is refused", async () => {
      const { event_id: first } = await bookTotal(db, 3, BEFORE, 100, { cleared: false });
      const [corrected] = await overlap((s) => bookTotal(s, 3, BEFORE, 150, { cleared: false, replaces: first }), (s) => bookTotal(s, 3, EVENING, 400, { deducts: true }));
      expect([await takings(BEFORE), await takings(EVENING)]).toEqual([150, 250]);
      await voidTotal(db, (await db.query<{ id: string }>("select id from public.scale_bookings where replaced_at is null and day_to = $1", [EVENING])).rows[0].id);
      const both = await overlap((s) => bookTotal(s, 3, EVENING, 400, { deducts: true }), (s) => refused(bookTotal(s, 3, BEFORE, 450, { cleared: false, replaces: corrected.event_id })));
      expect([both[1], await takings(BEFORE), await takings(EVENING)]).toEqual(["SCALE_TOTAL_IN_USE", 150, 250]);
    });

    it("a total and «no abrió» for the same day shut each other out, whichever comes first", async () => {
      expect((await overlap((s) => bookTotal(s, 3, EVENING, 600), (s) => refused(notOpened(s, 3, EVENING))))[1]).toBe("DAY_HAS_TICKETS");
      await overlap((s) => notOpened(s, 3, BEFORE), (s) => bookTotal(s, 3, BEFORE, 500));
      expect((await db.query("select day from public.shop_closed_days where shop_id = 3")).rows).toEqual([]);
    });

    it("one movement of the drawer taken back twice is taken back once", async () => {
      const { event_id: cancels } = await entry(db, "cash_movement", 3, EVENING, { direction: "out", reason: "supplier", amount: 60 });
      const back = (s: Session) => entry(s, "cash_movement", 3, EVENING, { cancels });
      expect((await overlap(back, back)).map((r) => r.result.cash_out)).toEqual([0, 0]);
      expect((await db.query<{ n: number }>("select count(*)::int as n from public.cash_movements where cancels is not null")).rows[0].n).toBe(1);
    });

    it("«Terminar» on two tablets: only one of them closed the shop", async () => {
      const finish = (s: Session) => entry(s, "day_finish", 3, EVENING, {});
      expect((await overlap(finish, finish)).map((r) => r.result.first)).toEqual([true, false]);
    });
  });

  describe("the products of a scale, and goods that change from kilos to units (release 4)", () => {
    const EVENING = daysAgo(1);
    const code = (sent: Promise<unknown>) => sent.then(() => "done", (err: { message: string }) => err.message);

    it("kilos being booked: whoever makes that product one by unit waits, and is refused", async () => {
      const { line, product: tea } = await weighedDraft(db, `Té ${randomUUID()}`);
      await a.begin();
      await bookProducts(a, 3, EVENING, [[tea, 1_000]]);
      const turned = code(byUnit(b, line));
      await b.waits();
      await a.commit();
      expect(await turned).toBe("PRODUCT_UNIT_FIXED");
      expect(await stock(db, 3, tea)).toBe(-1_000);
    });

    it("made one by unit first: its kilos wait, and are refused with nothing in the stock", async () => {
      const { line, product: tea } = await weighedDraft(db, `Té ${randomUUID()}`);
      await a.begin();
      await byUnit(a, line);
      const booked = code(bookProducts(b, 3, EVENING, [[tea, 1_000], [tomato, 500]]));
      await b.waits();
      await a.commit();
      expect(await booked).toBe("INVALID_PAYLOAD");
      expect([await stock(db, 3, tea), await stock(db, 3, tomato)]).toEqual([0, 0]);
    });

    it("a price being published for a shop whose scale is being typed: one after the other, no deadlock", async () => {
      const line = await delivery(db, tomato, [3]);
      await c.begin();
      await lockShops(c, [3]);
      // First in the queue for the shop. Did it not hold the product yet, it would want it next ...
      const booked = bookProducts(b, 3, EVENING, [[tomato, 1_000]]);
      await b.waits();
      // ... from this one, which would hold it by then and want the shop.
      const published = publish(a, [line]);
      await a.waits();
      await c.commit();
      expect([(await published).published.length, (await booked).result.has_products]).toEqual([1, true]);
      expect(await stock(db, 3, tomato)).toBe(9_000);
    });

    it("a sale of the same product in another shop does not wait for the scale", async () => {
      await a.begin();
      await bookProducts(a, 3, EVENING, [[tomato, 1_000]]);
      await b.query("set statement_timeout = '3s'");
      await sale(b, 1, tomato, 500, ago(0));
      await b.query("reset statement_timeout");
      await a.commit();
      expect([await stock(db, 1, tomato), await stock(db, 3, tomato)]).toEqual([49_500, -1_000]);
    });

    it("the products put right on two devices at once: the second is asked, and the stock falls once", async () => {
      const { event_id } = await bookProducts(db, 3, EVENING, [[tomato, 1_000]]);
      await a.begin();
      await bookProducts(a, 3, EVENING, [[tomato, 2_000]], event_id);
      const second = code(bookProducts(b, 3, EVENING, [[tomato, 4_000]], event_id));
      await b.waits();
      await a.commit();
      expect([await second, await stock(db, 3, tomato)]).toEqual(["ANSWER_NEEDED", -2_000]);
    });

    it("counted while the products are being typed: what was counted stands", async () => {
      await a.begin();
      await count(a, 3, tomato, 7_000, ago(5));
      const booked = bookProducts(b, 3, EVENING, [[tomato, 1_000]]);
      await b.waits();
      await a.commit();
      await booked;
      expect(await stock(db, 3, tomato)).toBe(7_000);
    });

    it("two drafts of one product turned at once, from two devices: both by unit, and no deadlock", async () => {
      const name = `Té ${randomUUID()}`;
      const [one, two] = [await weighedDraft(db, name), await weighedDraft(db, name)];
      await a.begin();
      await byUnit(a, one.line, 12);
      const other = byUnit(b, two.line, 6);
      await b.waits();
      await a.commit();
      expect((await other).changed).toEqual([two.line]);
      expect((await db.query("select sold_by, units_per_case from public.invoice_lines where product_id = $1 order by units_per_case", [one.product])).rows).toEqual([{ sold_by: "unit", units_per_case: 6 }, { sold_by: "unit", units_per_case: 12 }]);
    });

    it("a draft turned while it is being published: it is what the publication found", async () => {
      const { line, product: tea } = await weighedDraft(db, `Té ${randomUUID()}`);
      await a.begin();
      await publish(a, [line]);
      const turned = code(byUnit(b, line));
      await b.waits();
      await a.commit();
      expect(await turned).toBe("PRODUCT_UNIT_FIXED");
      expect((await db.query("select sold_by, is_active from public.products where id = $1", [tea])).rows).toEqual([{ sold_by: "weight", is_active: true }]);
    });

    it("a minimum set while a price is published: both stay", async () => {
      const { line, product: tea } = await weighedDraft(db, `Té ${randomUUID()}`);
      await byUnit(db, line);
      await a.begin();
      await publishUnits(a, line);
      const set = minimum(b, tea, 6);
      await b.waits();
      await a.commit();
      await set;
      expect((await db.query("select min_units, unit_price::float8 as price, offer_units from public.products where id = $1", [tea])).rows).toEqual([{ min_units: 6, price: 1.5, offer_units: 2 }]);
    });
  });

  it("counts of two shops taken back while goods move between them do not deadlock", async () => {
    await publish(db, [await delivery(db, tomato, [2])]);
    const counts = [randomUUID(), randomUUID()];
    await count(db, 1, tomato, 20_000, ago(5), counts[0]);
    await count(db, 2, tomato, 4_000, ago(5), counts[1]);
    const back = await requestTransfer(db, 2, 1, tomato);
    await c.begin();
    await lockShops(c, [1]);
    const first = voidCounts(a, [counts[1], counts[0]]);
    await a.waits();
    const second = approveTransfer(b, back);
    await b.waits();
    await c.commit();
    await Promise.all([first, second]);
    expect([await stock(db, 1, tomato), await stock(db, 2, tomato)]).toEqual([60_000, 0]);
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
    const booked: string[] = [];
    const failures: string[] = [];
    /** What a total or a mark may be answered with when others write the same evenings. Anything else is a failure. */
    const settled = (sent: Promise<unknown>) =>
      sent.catch((err: { message: string }) => {
        if (!["ANSWER_NEEDED", "SCALE_TOTAL_IN_USE", "SCALE_TOTAL_NOT_FOUND", "DAY_HAS_TICKETS", "INVALID_PAYLOAD"].includes(err.message)) throw err;
      });
    const saleTimes: number[] = [];
    const any = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

    const worker = async (session: Session) => {
      for (let i = 0; i < 60; i += 1) {
        const [shop, p, grams, at] = [any([1, 2, 3]), any(products), 1 + Math.floor(Math.random() * 3_000), ago(Math.random() * 600)];
        const id = randomUUID();
        try {
          const op = Math.random();
          if (op < 0.36) {
            const start = performance.now();
            await sale(session, shop, p, grams, at);
            saleTimes.push(performance.now() - start);
          } else if (op < 0.4) {
            await waste(session, shop, p, grams, at, id);
            wasted.push(id);
          } else if (op < 0.45) {
            await entry(session, "waste", shop, daysAgo(0), { product_id: p, grams, entry: "typed" }, "staff", id);
            wasted.push(id);
          } else if (op < 0.49 && wasted.length > 0) await voidWaste(session, any(wasted));
          else if (op < 0.55) {
            await count(session, shop, p, grams * 4, at, id);
            counted.push(id);
          } else if (op < 0.61) {
            await entry(session, "counts", shop, daysAgo(0), { context: "closing", list: products, items: [{ id, product_id: p, counted_at: ago(0), grams: grams * 4 }] }, "staff");
            counted.push(id);
          } else if (op < 0.65 && counted.length > 0) await voidCounts(session, [any(counted), any(counted)]);
          else if (op < 0.71) await publish(session, [await delivery(session, p, any([[1, 2], [2, 1], [3, 1], [2, 3, 1]]))]);
          else if (op < 0.77) await approveTransfer(session, await requestTransfer(session, shop, (shop % 3) + 1, p));
          else if (op < 0.79) await restart(session, shop);
          else if (op < 0.85) {
            const day = daysAgo(2 + Math.floor(Math.random() * 4));
            // Half of them with the scale's products, of the goods that are being sold, counted and priced.
            const typed = Math.random() < 0.5
              ? bookTotal(session, shop, day, grams, { cleared: any([true, false]), deducts: any([true, false]) })
              : bookProducts(session, shop, day, [[p, 500 * (1 + Math.floor(Math.random() * 9))], [any(products.filter((x) => x !== p)), 500]]);
            await settled(typed.then((r) => booked.push(r.event_id)));
          } else if (op < 0.87 && booked.length > 0) await settled(voidTotal(session, any(booked)));
          else if (op < 0.88) await settled(notOpened(session, shop, daysAgo(2 + Math.floor(Math.random() * 4))));
          else if (op < 0.9) await entry(session, "cash_movement", shop, daysAgo(0), { direction: "out", reason: "supplier", amount: 5 }, "staff");
          else if (op < 0.92) await entry(session, "day_finish", shop, daysAgo(0), {}, "staff");
          else if (op < 0.97) await till(session, shop);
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
