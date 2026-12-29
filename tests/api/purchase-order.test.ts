import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PurchaseOrderChangesSchema, PurchaseOrderSchema, type PurchaseOrder } from "@/lib/buying";
import { orderDay, PURCHASE_ORDER_COLUMNS } from "@/lib/public-demo/order-day";
import { byOurClock, OrderRequestSchema, type OrderRequest } from "@/lib/purchase/order-api";
import { keepLines } from "@/lib/purchase/order";
import { addBudget, addLines, EMPTY, overlay, pendingCount, queuedDays, readQueue, requestOf, settled, writeQueue, type Queue } from "@/lib/purchase/save-queue";
import { createProduct, createTestDb, madridInstant, setNow, value } from "../sql/helpers";
import { MemoryStorage } from "../support/memory-storage";

/** A phone and a laptop on one order: wrong clocks, lost answers, hours without signal (LMO.md O1c). */

let db: PGlite;
beforeAll(async () => {
  db = await createTestDb({ clock: true });
});
afterAll(() => db.close());

const DAY = "2026-12-29";
/** What the route does, at our time `now`. */
async function arrive(request: OrderRequest, now: number): Promise<PurchaseOrder> {
  await setNow(db, new Date(now).toISOString());
  const changes = PurchaseOrderChangesSchema.parse(byOurClock(OrderRequestSchema.parse(request), new Date(now)));
  return PurchaseOrderSchema.parse(await value(db, "public.save_purchase_order($1, $2::jsonb)", [DAY, JSON.stringify(changes)]));
}
const reset = () => db.exec("delete from public.purchase_order_lines; delete from public.purchase_orders");
const stored = (order: PurchaseOrder, id: string) => order.lines.find((l) => l.product_id === id)?.crates ?? null;

/** A device whose clock is `skew` ms wrong, which has one request on its way at most. */
class Device {
  queue: Queue = EMPTY;
  constructor(readonly skew: number) {}
  clock(now: number) {
    return new Date(now + this.skew).toISOString();
  }
  write(product: string, crates: number | null, now: number) {
    this.queue = addLines(this.queue, [{ product_id: product, crates, calculated: 4, written_at: this.clock(now) }]);
  }
}

const HOUR = 3_600_000;
const MINUTE = 60_000;
const at = async (time: string, day = "2026-12-28") => Date.parse(await madridInstant(db, day, time));

describe("O1c", () => {
  it.each([0, -15 * MINUTE, 15 * MINUTE, 5 * HOUR])("7 written at 21:20 offline does not bring back the line removed at 21:30 (phone %i ms off)", async (skew) => {
    await reset();
    const id = await createProduct(db, { name: `Tomate ${skew}`, category: "Hortaliza", crateWeightGrams: 6000 });
    const phone = new Device(skew);
    const laptop = new Device(0);
    phone.write(id, 7, await at("21:20"));
    laptop.write(id, 4, await at("21:25"));
    await arrive(requestOf(laptop.queue, DAY, laptop.clock(await at("21:25"))), await at("21:25"));
    laptop.queue = EMPTY;
    laptop.write(id, null, await at("21:30"));
    await arrive(requestOf(laptop.queue, DAY, laptop.clock(await at("21:30"))), await at("21:30"));
    const after = await arrive(requestOf(phone.queue, DAY, phone.clock(await at("05:00", DAY))), await at("05:00", DAY));
    expect(stored(after, id)).toBeNull();
    // And written at 21:40 it stands.
    phone.queue = EMPTY;
    phone.write(id, 7, await at("21:40"));
    expect(stored(await arrive(requestOf(phone.queue, DAY, phone.clock(await at("05:01", DAY))), await at("05:01", DAY)), id)).toBe(7);
  });
});

describe("the queue on the device", () => {
  it("keeps one figure per product, survives a reload, and shows over the server's order", () => {
    const storage = new MemoryStorage();
    let queue = addLines(EMPTY, [{ product_id: "a", crates: 5, calculated: 4, written_at: "2026-12-29T05:00:00.000Z" }]);
    queue = addLines(queue, [{ product_id: "a", crates: 6, calculated: 4, written_at: "2026-12-29T05:00:00.000Z" }]);
    queue = addBudget(queue, 600, "2026-12-29T05:00:00.000Z");
    expect(writeQueue(storage, DAY, queue)).toBe(true);
    expect(queuedDays(storage)).toEqual([DAY]);
    expect(pendingCount(readQueue(storage, DAY))).toBe(2);
    const order: PurchaseOrder = { market_day: DAY, budget: null, budget_set: false, last_budget: null, updated_at: null, lines: [] };
    expect(overlay(order, readQueue(storage, DAY))).toMatchObject({ budget: 600, budget_set: true, lines: [{ product_id: "a", crates: 6 }] });
    storage.full = true;
    expect(writeQueue(storage, DAY, queue)).toBe(false);
  });

  it("an answered request leaves only what was written since", () => {
    let queue = addLines(EMPTY, [{ product_id: "a", crates: 5, calculated: 4, written_at: "2026-12-29T05:00:00.000Z" }]);
    const sent = requestOf(queue, DAY, "2026-12-29T05:00:01.000Z");
    queue = addLines(queue, [{ product_id: "b", crates: 1, calculated: null, written_at: "2026-12-29T05:00:02.000Z" }]);
    expect(Object.keys(settled(queue, sent, 500, true).lines)).toEqual(["b"]);
    expect(Object.keys(settled(queue, sent, 500, false).lines).sort()).toEqual(["a", "b"]);
  });

  it("a newer figure is not taken for the older one after a slow request", async () => {
    await reset();
    const id = await createProduct(db, { name: "Kiwi lento", category: "Fruta", crateWeightGrams: 5000 });
    const phone = new Device(0);
    const start = await at("05:00", DAY);
    phone.write(id, 5, start);
    const first = requestOf(phone.queue, DAY, phone.clock(start + 1000));
    phone.write(id, 6, start + 2000);
    // The first one needs 14 s to get there, the second one none.
    await arrive(first, start + 15_000);
    phone.queue = settled(phone.queue, first, 14_000, false);
    expect(stored(await arrive(requestOf(phone.queue, DAY, phone.clock(start + 16_000)), start + 16_000), id)).toBe(6);
  });
});

/** mulberry32: the same seed, the same history. */
function dice(seed: number) {
  return (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

const TIMEOUT = 15_000;

describe("two devices over random histories", () => {
  it("what was written last stands, a removed line stays removed, nothing is lost and everything arrives", async () => {
    const products = [] as string[];
    for (const i of [1, 2, 3]) products.push(await createProduct(db, { name: `Azar ${i}`, category: "Fruta", crateWeightGrams: 5000 }));
    for (let seed = 1; seed <= 120; seed += 1) {
      await reset();
      const d = dice(seed);
      const devices = [new Device((d(21) - 10) * 7 * MINUTE), new Device((d(21) - 10) * 7 * MINUTE)];
      const writes: Array<{ device: number; product: string; crates: number | null; at: number; n: number }> = [];
      let now = await at("20:00");
      /** Sends a device's queue; `signal` false: nothing gets there. */
      const send = async (i: number, signal: boolean, lost: boolean) => {
        const device = devices[i];
        if (pendingCount(device.queue) === 0) return;
        const request = requestOf(device.queue, DAY, device.clock(now));
        const slow = d(5) === 0 ? d(TIMEOUT - 1000) : d(400);
        // He goes on tapping while it is on its way.
        if (d(3) === 0) write(i, now + Math.floor(slow / 2));
        if (signal) await arrive(request, now + slow);
        const answered = signal && !lost;
        device.queue = settled(device.queue, request, answered ? slow : signal ? TIMEOUT : 20, answered);
        now += answered ? slow : TIMEOUT;
      };
      function write(i: number, time: number) {
        const product = products[d(3)];
        const crates = d(5) === 0 ? null : d(20);
        devices[i].write(product, crates, time);
        writes.push({ device: i, product, crates, at: time, n: writes.length });
      }
      for (let step = 0; step < 14; step += 1) {
        now += d(4) === 0 ? d(3 * HOUR) : d(40_000);
        const i = d(2);
        if (d(2) === 0) write(i, now);
        else await send(i, d(3) !== 0, d(4) === 0);
      }
      let last: PurchaseOrder | null = null;
      for (const i of [0, 1]) {
        now += MINUTE;
        const request = requestOf(devices[i].queue, DAY, devices[i].clock(now));
        last = await arrive(request, now);
        devices[i].queue = settled(devices[i].queue, request, 100, true);
        expect(pendingCount(devices[i].queue), `seed ${seed}`).toBe(0);
      }
      for (const product of products) {
        const mine = writes.filter((w) => w.product === product);
        if (mine.length === 0) continue;
        const newest = Math.max(...mine.map((w) => w.at));
        // A figure that may stand: the last of its device, and no figure of the other one written clearly after it.
        const may = mine.filter((w) => !mine.some((v) => v.device === w.device && v.n > w.n) && w.at >= newest - 4 * TIMEOUT);
        expect(may.map((w) => w.crates), `seed ${seed}: ${JSON.stringify(mine)}`).toContain(stored(last!, product));
      }
    }
  }, 120_000);
});

describe("the public demo's order", () => {
  it("is the same budget for a day on every server, and loads", async () => {
    await reset();
    const made = orderDay({ marketDay: DAY, at: "2026-12-28T20:00:00.000Z" });
    expect(made).toEqual(orderDay({ marketDay: DAY, at: "2026-12-28T20:00:00.000Z" }));
    const [day, budget, set, at] = made.purchase_orders[0];
    await db.query(`insert into public.purchase_orders (${PURCHASE_ORDER_COLUMNS.purchase_orders}) values ($1, $2, $3, $4)`, [day, budget, set, at]);
    expect(Number(budget)).toBeGreaterThanOrEqual(500);
  });
});

describe("a screen that was read before another device wrote", () => {
  it("'Dejar el pedido así' does not replace what it never showed", async () => {
    await reset();
    const id = await createProduct(db, { name: "Uva vieja pantalla", category: "Fruta", crateWeightGrams: 5000 });
    const [laptop, phone] = [new Device(0), new Device(7 * MINUTE)];
    const read = await at("21:30");
    laptop.write(id, 12, await at("21:40"));
    await arrive(requestOf(laptop.queue, DAY, laptop.clock(await at("21:40"))), await at("21:40"));
    // The phone, still showing what it read at 21:30, keeps the order at 21:50: the calculated 4.
    phone.queue = addLines(phone.queue, keepLines([{ id, crates: 4, own: { mine: null, calculated: 4 } } as never], () => phone.clock(read)));
    const after = await arrive(requestOf(phone.queue, DAY, phone.clock(await at("21:50"))), await at("21:50"));
    expect(stored(after, id)).toBe(12);
  });
});
