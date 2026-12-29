import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ago, answerSilent, approveTransfer, bookTotal, broken, changePrice, cleanShops, count, daysAgo, delivery, drawer, entry, lockShops, move, notOpened, parts, poll, priceList, pricesSet, product, publish, requestTransfer, restart, sale, silentTablet, stock, story, till, voidCount, voidCounts, voidTotal, voidWaste, waste, writeLine, type Connection } from "../pg/actors";
import { expectPgError, setupTestDb } from "./helpers";

/**
 * The calls of tests/pg/locking.test.ts, one after another, so that every machine checks them and
 * what they must leave behind. What only two connections can show runs in CI.
 */

const db = setupTestDb();
const connection = (): Connection => db();
let tomato: string;

beforeEach(async () => {
  await cleanShops(connection());
  tomato = await product(connection(), `Tomate ${randomUUID()}`);
  await publish(connection(), [await delivery(connection(), tomato, [1, 1, 1, 1, 1])]);
});

describe("each writer of the ledger, in both orders", () => {
  it("a sale from before a count leaves what was counted, whichever arrives first", async () => {
    await count(connection(), 1, tomato, 36_000, ago(10));
    await sale(connection(), 1, tomato, 3_000, ago(20));
    expect(await stock(connection(), 1, tomato)).toBe(36_000);
    const pear = await product(connection(), `Pera ${randomUUID()}`);
    await sale(connection(), 1, pear, 3_000, ago(20));
    await count(connection(), 1, pear, 36_000, ago(10));
    expect(await stock(connection(), 1, pear)).toBe(36_000);
    expect(await broken(connection())).toEqual([]);
  });

  it("deliveries, transfers, waste, counts and their undoing leave the ledger whole", async () => {
    const other = await product(connection(), `Uva ${randomUUID()}`);
    expect((await publish(connection(), [await delivery(connection(), tomato, [1, 2]), await delivery(connection(), other, [2, 1])])).published).toHaveLength(2);
    await approveTransfer(connection(), await requestTransfer(connection(), 1, 2, tomato));
    await approveTransfer(connection(), await requestTransfer(connection(), 2, 1, tomato));
    await move(connection(), 1, tomato, -1_000);
    await move(connection(), 2, tomato, 1_000);
    expect([await stock(connection(), 1, tomato), await stock(connection(), 2, tomato)]).toEqual([59_000, 11_000]);
    await move(connection(), 2, tomato, -1_000);
    await move(connection(), 1, tomato, 1_000);
    const [wasted, counted] = [randomUUID(), randomUUID()];
    await waste(connection(), 1, tomato, 500, ago(30), wasted);
    await count(connection(), 1, tomato, 20_000, ago(5), counted);
    await voidWaste(connection(), wasted);
    expect(await stock(connection(), 1, tomato)).toBe(20_000);
    await voidCount(connection(), counted);
    expect([await stock(connection(), 1, tomato), await stock(connection(), 2, tomato)]).toEqual([60_000, 10_000]);
    expect((await poll(connection())).max_ledger_id).toBeGreaterThan(0);
    expect(await broken(connection())).toEqual([]);
  });

  it("starting a shop from nothing leaves nothing, and a count from before it still says what was counted", async () => {
    await count(connection(), 1, tomato, 20_000, ago(5));
    await restart(connection(), 1);
    expect(await stock(connection(), 1, tomato)).toBe(0);
    // It was still on its way: the count takes it back, and the shop stays at nothing.
    await waste(connection(), 1, tomato, 500, ago(30));
    expect(await stock(connection(), 1, tomato)).toBe(0);
    expect(await broken(connection())).toEqual([]);
  });

  it("a restart holds for its whole shop: it takes back what a count from before it writes, also for goods that came later", async () => {
    await count(connection(), 1, tomato, 20_000, ago(5));
    await sale(connection(), 1, tomato, 1_000, ago(1));
    expect(await parts(connection(), 1, tomato), await story(connection(), 1, tomato)).toEqual({ delivered: 50_000, counted: -30_000, takenBack: 0, sold: -1_000, stock: 19_000 });
    await restart(connection(), 1);
    const pear = await product(connection(), `Pera ${randomUUID()}`);
    await publish(connection(), [await delivery(connection(), pear, [1, 1, 1, 1, 1])]);
    await count(connection(), 1, pear, 20_000, ago(5));
    await sale(connection(), 1, pear, 1_000, ago(0));
    expect(await parts(connection(), 1, pear), await story(connection(), 1, pear)).toEqual({ delivered: 50_000, counted: -30_000, takenBack: 30_000, sold: -1_000, stock: 49_000 });
    expect(await broken(connection())).toEqual([]);
  });

  it("the order, the prices for the scale and the silent tablet, one call after another", async () => {
    await writeLine(connection(), tomato, null, 5);
    expect((await writeLine(connection(), tomato, 7, 10)).lines).toEqual([]);
    expect((await writeLine(connection(), tomato, 9, 3)).lines).toMatchObject([{ crates: 9 }]);
    await pricesSet(connection(), tomato, 2);
    expect(await priceList(connection())).not.toContain(tomato);
    await changePrice(connection(), tomato, 3);
    expect(await priceList(connection())).toContain(tomato);
    await silentTablet(connection(), 1, tomato);
    const { event_id } = await drawer(connection(), 1, false);
    expect((await answerSilent(connection(), event_id, "used")).missing).toContain("silent_tablet");
    expect((await answerSilent(connection(), event_id, "unused")).missing).not.toContain("silent_tablet");
  });

  it("the entries of the lock tests say here what their second one is told there", async () => {
    const [evening, before] = [daysAgo(1), daysAgo(2)];
    const refused = (sent: Promise<unknown>) => sent.then(() => "stored", (err: { message: string }) => err.message);
    const { event_id: first } = await bookTotal(connection(), 3, before, 100, { cleared: false });
    expect(await refused(bookTotal(connection(), 3, before, 700))).toBe("ANSWER_NEEDED");
    const { event_id: corrected } = await bookTotal(connection(), 3, before, 150, { cleared: false, replaces: first });
    const next = await bookTotal(connection(), 3, evening, 400, { deducts: true });
    expect(next.result).toMatchObject({ takings: 250 });
    expect(await refused(bookTotal(connection(), 3, before, 450, { cleared: false, replaces: corrected }))).toBe("SCALE_TOTAL_IN_USE");
    expect(await refused(notOpened(connection(), 3, evening))).toBe("DAY_HAS_TICKETS");
    await voidTotal(connection(), next.event_id);
    await notOpened(connection(), 3, evening);
    await bookTotal(connection(), 3, evening, 400, { deducts: true });
    const { event_id: cancels } = await entry(connection(), "cash_movement", 3, evening, { direction: "out", reason: "supplier", amount: 60 });
    for (const cash_out of [0, 0]) expect((await entry(connection(), "cash_movement", 3, evening, { cancels })).result).toMatchObject({ cash_out });
    for (const isFirst of [true, false]) expect((await entry(connection(), "day_finish", 3, evening, {})).result).toEqual({ first: isFirst });
    expect((await till(connection(), 3)).closing).not.toBeNull();

    await publish(connection(), [await delivery(connection(), tomato, [2])]);
    const counts = [randomUUID(), randomUUID()];
    await count(connection(), 1, tomato, 20_000, ago(5), counts[0]);
    await count(connection(), 2, tomato, 4_000, ago(5), counts[1]);
    await voidCounts(connection(), [counts[1], counts[0], counts[0]]);
    await approveTransfer(connection(), await requestTransfer(connection(), 2, 1, tomato));
    expect([await stock(connection(), 1, tomato), await stock(connection(), 2, tomato)]).toEqual([60_000, 0]);
    expect(await broken(connection())).toEqual([]);
  });

  it("the check itself notices a count that no longer stands and a stock that is off", async () => {
    await count(connection(), 1, tomato, 20_000, ago(5));
    await db().exec("begin; set local session_replication_role = replica");
    await db().query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, happened_at) values (1, $1, -100, 'sale', gen_random_uuid(), $2)", [tomato, ago(60)]);
    expect((await broken(connection())).map((b) => (b as { what: string }).what).sort()).toEqual(["count", "level"]);
    await db().exec("rollback");
    // And a total that takes off one that is not there, on a day marked as "no abrió".
    const { event_id } = await bookTotal(connection(), 3, daysAgo(1), 400);
    await db().exec("begin; set local session_replication_role = replica");
    await db().query("update public.scale_reports set deducts_day = $2 where booking_id = $1", [event_id, daysAgo(3)]);
    await db().query("insert into public.shop_closed_days (shop_id, day) values (3, $1)", [daysAgo(1)]);
    expect((await broken(connection())).map((b) => (b as { what: string }).what).sort()).toEqual(["mark", "total"]);
    await db().exec("rollback");
  });

  it("is refused under any other isolation level, where a count could miss a sale without an error", async () => {
    await db().exec("begin isolation level repeatable read");
    await expectPgError(lockShops(connection(), [1]), /READ COMMITTED/);
    await db().exec("rollback; begin isolation level serializable");
    await expectPgError(sale(connection(), 1, tomato, 100, ago(0)), /READ COMMITTED/);
    await db().exec("rollback");
  });
});
