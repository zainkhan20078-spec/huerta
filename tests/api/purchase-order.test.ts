import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PurchaseOrderChangesSchema, PurchaseOrderSchema, type PurchaseOrder } from "@/lib/buying";
import { orderDay, PURCHASE_ORDER_COLUMNS } from "@/lib/public-demo/order-day";
import { OrderRequestSchema, serverOffset, type OrderRequest } from "@/lib/purchase/order-api";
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
  const { day, ...rest } = OrderRequestSchema.parse(request);
  const changes = PurchaseOrderChangesSchema.parse(rest);
  expect(day).toBe(DAY);
  return PurchaseOrderSchema.parse(await value(db, "public.save_purchase_order($1, $2::jsonb)", [DAY, JSON.stringify(changes)]));
}
const reset = () => db.exec("delete from public.purchase_order_lines; delete from public.purchase_orders");
const stored = (order: PurchaseOrder, id: string) => order.lines.find((l) => l.product_id === id)?.crates ?? null;

/** A device whose clock is `skew` ms wrong. It puts it right with what our server last told it, `slow` ms each way at worst. */
class Device {
  queue: Queue = EMPTY;
  offset: number;
  constructor(
    public skew: number,
    slow = 0,
  ) {
    this.offset = serverOffset(new Date(slow).toISOString(), skew, skew + slow);
  }
  /** What it stamps at our time `now`. */
  stamp(now: number) {
    return new Date(now + this.skew + this.offset).toISOString();
  }
  write(product: string, crates: number | null, now: number) {
    this.queue = addLines(this.queue, [{ product_id: product, crates, calculated: 4, written_at: this.stamp(now) }]);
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
    await arrive(requestOf(laptop.queue, DAY), await at("21:25"));
    laptop.queue = EMPTY;
    laptop.write(id, null, await at("21:30"));
    await arrive(requestOf(laptop.queue, DAY), await at("21:30"));
    const after = await arrive(requestOf(phone.queue, DAY), await at("05:00", DAY));
    expect(stored(after, id)).toBeNull();
    // And written at 21:40 it stands.
    phone.queue = EMPTY;
    phone.write(id, 7, await at("21:40"));
    expect(stored(await arrive(requestOf(phone.queue, DAY), await at("05:01", DAY)), id)).toBe(7);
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
    const order: PurchaseOrder = { market_day: DAY, budget: null, budget_set: false, last_budget: null, last_budget_day: null, updated_at: null, lines: [] };
    expect(overlay(order, readQueue(storage, DAY))).toMatchObject({ budget: 600, budget_set: true, lines: [{ product_id: "a", crates: 6 }] });
    storage.full = true;
    expect(writeQueue(storage, DAY, queue)).toBe(false);
  });

  it("an answered request leaves only what was written since", () => {
    let queue = addLines(EMPTY, [{ product_id: "a", crates: 5, calculated: 4, written_at: "2026-12-29T05:00:00.000Z" }]);
    const sent = requestOf(queue, DAY);
    queue = addLines(queue, [{ product_id: "b", crates: 1, calculated: null, written_at: "2026-12-29T05:00:02.000Z" }]);
    expect(Object.keys(settled(queue, sent, true).lines)).toEqual(["b"]);
    expect(Object.keys(settled(queue, sent, false).lines).sort()).toEqual(["a", "b"]);
  });

  it("a newer figure is not taken for the older one after a slow request", async () => {
    await reset();
    const id = await createProduct(db, { name: "Kiwi lento", category: "Fruta", crateWeightGrams: 5000 });
    const phone = new Device(0);
    const start = await at("05:00", DAY);
    phone.write(id, 5, start);
    const first = requestOf(phone.queue, DAY);
    phone.write(id, 6, start + 2000);
    await arrive(first, start + 15_000);
    phone.queue = settled(phone.queue, first, false);
    expect(stored(await arrive(requestOf(phone.queue, DAY), start + 16_000), id)).toBe(6);
  });
});

describe("what a request's journey cannot change", () => {
  it("a request that arrives minutes after the phone gave up on it replaces nothing newer", async () => {
    await reset();
    const id = await createProduct(db, { name: "Pera atascada", category: "Fruta", crateWeightGrams: 5000 });
    const phone = new Device(-7 * MINUTE);
    const laptop = new Device(0);
    const start = await at("05:00", DAY);
    phone.write(id, 5, start);
    const stuck = requestOf(phone.queue, DAY);
    // He gives up on it after 15 s, writes 6 and that one arrives; so does a figure of the laptop.
    phone.queue = settled(phone.queue, stuck, false);
    phone.write(id, 6, start + 20_000);
    expect(stored(await arrive(requestOf(phone.queue, DAY), start + 21_000), id)).toBe(6);
    expect(stored(await arrive(stuck, start + 5 * MINUTE), id)).toBe(6);
    laptop.write(id, 9, start + 6 * MINUTE);
    await arrive(requestOf(laptop.queue, DAY), start + 6 * MINUTE);
    expect(stored(await arrive(stuck, start + 10 * MINUTE), id)).toBe(9);
  });

  it.each([3 * HOUR, -3 * HOUR])("the phone's clock changed by %i ms between writing and sending moves nothing", async (jump) => {
    await reset();
    const id = await createProduct(db, { name: `Higo ${jump}`, category: "Fruta", crateWeightGrams: 5000 });
    const phone = new Device(0);
    const laptop = new Device(0);
    phone.write(id, 7, await at("21:20"));
    phone.skew += jump;
    laptop.write(id, 4, await at("21:30"));
    await arrive(requestOf(laptop.queue, DAY), await at("21:30"));
    expect(stored(await arrive(requestOf(phone.queue, DAY), await at("05:00", DAY)), id)).toBe(4);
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
      const devices = [new Device((d(21) - 10) * 7 * MINUTE, d(4000)), new Device((d(21) - 10) * 7 * MINUTE, d(4000))];
      const writes: Array<{ device: number; product: string; crates: number | null; at: number; n: number }> = [];
      let now = await at("20:00");
      const late: OrderRequest[] = [];
      /** Sends a device's queue; `signal` false: nothing gets there. */
      const send = async (i: number, signal: boolean, lost: boolean) => {
        const device = devices[i];
        if (pendingCount(device.queue) === 0) return;
        const request = requestOf(device.queue, DAY);
        const slow = d(5) === 0 ? d(TIMEOUT - 1000) : d(400);
        // He goes on tapping while it is on its way.
        if (d(3) === 0) write(i, now + Math.floor(slow / 2));
        if (signal) await arrive(request, now + slow);
        const answered = signal && !lost;
        device.queue = settled(device.queue, request, answered);
        // Now and then the one he gave up on arrives much later.
        if (signal && lost && d(3) === 0) late.push(request);
        else if (late.length > 0 && d(4) === 0) await arrive(late.shift()!, now + slow);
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
        const request = requestOf(devices[i].queue, DAY);
        last = await arrive(request, now);
        devices[i].queue = settled(devices[i].queue, request, true);
        expect(pendingCount(devices[i].queue), `seed ${seed}`).toBe(0);
      }
      for (const request of late) last = await arrive(request, (now += MINUTE));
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
    await arrive(requestOf(laptop.queue, DAY), await at("21:40"));
    // The phone, still showing what it read at 21:30, keeps the order at 21:50: the calculated 4.
    phone.queue = addLines(phone.queue, keepLines([{ id, crates: 4, own: { mine: null, calculated: 4 } } as never], () => phone.stamp(read)));
    const after = await arrive(requestOf(phone.queue, DAY), await at("21:50"));
    expect(stored(after, id)).toBe(12);
  });
});
