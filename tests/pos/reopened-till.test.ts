import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergedDay } from "@/lib/closing/merge";
import { waitingRows } from "@/lib/closing/prices";
import type { ChangedPrice } from "@/lib/closing/types";
import { EntryOutbox, type DeliveredKept, type Entry } from "@/lib/offline/outbox";
import { MemoryOutboxStore, type StoredEntry } from "@/lib/offline/outbox-store";
import { SaleQueue } from "@/lib/offline/sale-queue";
import { MemorySaleStore, type QueuedSale } from "@/lib/offline/sale-store";
import { TillClock } from "@/lib/offline/till-clock";
import { counts, DAY, drawer, entry, finish, info, LIST, total, waste } from "../closing/world";
import { FakeServer, paidOut, saleOf, uuid } from "../support/till-world";

/** A till opened from a page stored before its last entries were delivered ("Abrir sin red"). */

const asStored = (e: Entry): StoredEntry => {
  const stored: Partial<Entry> = { ...e, state: "pending" };
  delete stored.result;
  return stored as StoredEntry;
};

/** One of each kind that goes through the outbox. */
const OWN = [
  waste(1),
  counts(2, LIST.slice(0, 5)),
  total(3, 592.4),
  entry(4, "cash_movement", { direction: "out", reason: "supplier", amount: 60 }),
  drawer(5, 306.85),
  finish(6),
  entry(7, "prices_set", { prices: [{ product_id: LIST[0], price_per_kg: 2.5 }] }),
];

let server: FakeServer;
let open: EntryOutbox[] = [];
function till(kept?: DeliveredKept, more: Partial<ConstructorParameters<typeof EntryOutbox>[0]> = {}) {
  const store = new MemoryOutboxStore();
  const sales = new SaleQueue({ store: new MemorySaleStore(), fetchImpl: server.fetch });
  const core = new EntryOutbox({ store, sales, fetchImpl: server.fetch, clock: new TillClock(), locks: null, channel: null, kept, ...more });
  open.push(core);
  // The shop of tests/closing/world.ts.
  return { core, store, outbox: core.forShop(3) };
}

beforeEach(() => {
  server = new FakeServer();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  for (const core of open) core.dispose();
  open = [];
  vi.restoreAllMocks();
});

describe("what was delivered after the page was stored", () => {
  const kept: DeliveredKept = { since: () => OWN.map((e) => ({ entry: asStored(e), result: null })), keep: () => undefined };

  it("is part of the day again, every kind of it, waits for nothing and is never sent", async () => {
    const { core, outbox } = till(kept);
    const day = mergedDay(info(), DAY, outbox.entries());
    expect(day.movements).toMatchObject([{ amount: 60 }]);
    expect([day.waste.length, day.counted.length, day.booking?.takings, day.cash.status !== "none", day.finished_at !== null]).toEqual([1, 5, 592.4, true, true]);
    const price = { product_id: LIST[0], price_per_kg: 2.5, unit_price: null, offer_units: null, offer_price: null, changed_at: null } as unknown as ChangedPrice;
    expect(waitingRows([price], outbox.entries("prices_set"))).toEqual([]);
    expect(outbox.unsent).toBe(0);
    await core.resume();
    expect(server.sent).toEqual([]);
    expect(outbox.entries()).toHaveLength(OWN.length);
  });

  it("counts once when the poll that has it arrives, and is then forgotten", () => {
    const { core, outbox } = till(kept);
    const polled = info({ days: [info().days[0], mergedDay(info(), DAY, OWN)] });
    expect(mergedDay(polled, DAY, outbox.entries())).toEqual(polled.days[1]);
    core.pollArrived(core.pollStarted(), true);
    expect(outbox.entries()).toEqual([]);
  });

  it("a new entry comes after it, also if the page died before the old one left the tablet", async () => {
    const { core, store, outbox } = till(kept);
    store.rows.set(OWN[3].id, asStored(OWN[3]));
    await core.resume();
    expect([server.sent, store.rows.size]).toEqual([[], 0]);
    expect((await outbox.submit(paidOut(5, uuid(50)))).seq).toBe(OWN[6].seq + 1);
  });

  it("is written down before it leaves the tablet", async () => {
    const seen: unknown[] = [];
    const { outbox, store, core } = till({ since: () => [], keep: (e, result) => void seen.push([e.id, result, store.rows.has(e.id)]) });
    await outbox.submit(paidOut(60, uuid(1)));
    await core.run("force");
    expect(seen).toEqual([[uuid(1), { n: 1 }, true]]);
    expect(store.rows.size).toBe(0);
  });
});

describe("a full device", () => {
  const full = () => new DOMException("full", "QuotaExceededError");

  it("a sale takes the room of the copies, and is stored once", async () => {
    let room = false;
    class Full extends MemorySaleStore {
      override async put(sale: QueuedSale): Promise<void> {
        if (!room) throw full();
        await super.put(sale);
      }
    }
    const store = new Full();
    const makeRoom = vi.fn(async () => (room = true));
    const queue = new SaleQueue({ store, fetchImpl: server.fetch, makeRoom });
    await queue.enqueue(saleOf(1));
    expect(makeRoom).toHaveBeenCalledTimes(1);
    expect((await store.list()).map((s) => s.sale_id)).toEqual([uuid(1)]);
  });

  it("with nothing to give, the sale is refused as before and the ticket stays", async () => {
    class Full extends MemorySaleStore {
      override put(): Promise<void> {
        return Promise.reject(full());
      }
    }
    const queue = new SaleQueue({ store: new Full(), fetchImpl: server.fetch, makeRoom: async () => false });
    await expect(queue.enqueue(saleOf(1))).rejects.toMatchObject({ name: "QuotaExceededError" });
  });

  it("an entry too", async () => {
    const store = new MemoryOutboxStore();
    const change = store.change.bind(store);
    let room = false;
    store.change = (decide) => (room ? change(decide) : Promise.reject(full()));
    const { outbox } = till(undefined, { store, makeRoom: async () => (room = true) });
    expect((await outbox.submit(paidOut(60, uuid(1)))).state).toBe("pending");
  });
});
