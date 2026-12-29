import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergedDay } from "@/lib/closing/merge";
import { waitingRows } from "@/lib/closing/prices";
import type { ChangedPrice } from "@/lib/closing/types";
import { EntryOutbox, type DeliveredKept, type Entry } from "@/lib/offline/outbox";
import { MemoryOutboxStore, type StoredEntry } from "@/lib/offline/outbox-store";
import { applyLedgerToCatalog, catalogFromSnapshot, inventoryKey } from "@/lib/pos/catalog";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { deliveredWaste } from "@/lib/pos/spoilage-client";
import { EMPTY_TICKET, ticketReducer, toRecordSaleRequest } from "@/lib/pos/ticket";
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

describe("goods sold by the unit", () => {
  const COLA = LIST[0];

  it("their waste and their count, delivered after the copy was made, are there again in units", () => {
    const own = [
      entry(1, "waste", { product_id: COLA, units: 3, entry: "units" }),
      entry(2, "waste", { product_id: LIST[1], units: 2, entry: "units" }),
      entry(3, "counts", { context: "anytime", items: [{ id: uuid(90), product_id: LIST[1], counted_at: "2026-12-28T20:30:00.000Z", units: 24 }] }),
      waste(4, {}, 1500),
    ];
    const kept: DeliveredKept = { since: () => own.map((e, i) => ({ entry: asStored(e), result: { ledger_id: 100 + i, duplicate: false, ...(i < 2 ? { remaining_units: 9 } : { remaining_grams: 0 }) } })), keep: () => undefined };
    const { outbox } = till(kept);
    expect(mergedDay(info(), DAY, outbox.entries()).waste.map((w) => [w.product_id, w.units ?? null, w.grams ?? null])).toEqual(expect.arrayContaining([[COLA, 3, null], [LIST[1], 2, null], [COLA, null, 1500]]));

    // Off the stock of the copy: units off units, grams off grams, and not what the count has put right since.
    const rows = deliveredWaste(outbox.entries());
    expect(rows).toEqual([
      { id: 100, shop_id: 3, product_id: COLA, grams_delta: null, units_delta: -3 },
      { id: 103, shop_id: 3, product_id: COLA, grams_delta: -1500 },
    ]);
    const copy = catalogFromSnapshot({ products: [], inventory: [{ shop_id: 3, product_id: COLA, remaining_units: 12 }], max_ledger_id: 50, transfers: [] });
    const now = rows.reduce(applyLedgerToCatalog, copy);
    expect(now.units[inventoryKey(3, COLA)]).toBe(9);
    // Twice, as React does in development, and once a poll has them: nothing more.
    expect(rows.reduce(applyLedgerToCatalog, now).units).toEqual(now.units);
    const polled = catalogFromSnapshot({ products: [], inventory: [{ shop_id: 3, product_id: COLA, remaining_units: 9 }], max_ledger_id: 200, transfers: [] });
    expect(rows.reduce(applyLedgerToCatalog, polled).units[inventoryKey(3, COLA)]).toBe(9);
  });

  it("three with an offer, charged without a network on a reopened till: once on the server, though an answer is lost, at the ticket's price", async () => {
    const offer = { units: 2, price: 2.8 };
    let ticket = EMPTY_TICKET;
    for (const line_id of ["a", "b", "c"]) ticket = ticketReducer(ticket, { type: "addUnit", line: { line_id, product_id: COLA, name: "Cola", unit_price: 1.5, offer } });
    const request = toRecordSaleRequest({ lines: ticket.lines, shopId: 3, paymentMethod: "cash", saleId: uuid(70), soldAt: "2026-12-28T12:00:00.000Z", deviceId: "pos-1" });

    const bodies: unknown[] = [];
    const fetchImpl = (url: string, init: RequestInit) => {
      bodies.push((JSON.parse(String(init.body)) as { items: unknown }).items);
      return server.fetch(url, init);
    };
    const store = new MemorySaleStore();
    server.online = false;
    const before = new SaleQueue({ store, fetchImpl });
    await before.enqueue(request);
    await before.flush();
    before.dispose();

    // The page is opened again: another queue on the same tablet.
    const after = new SaleQueue({ store, fetchImpl });
    await after.refresh();
    expect(after.getSnapshot().pendingCount).toBe(1);
    server.online = true;
    server.fate = () => "answer-lost";
    await after.flush({ force: true });
    server.fate = () => "ok";
    await after.flush({ force: true });
    await after.flush({ force: true });
    expect(server.applied).toEqual([uuid(70)]);
    expect(bodies).toEqual(Array(3).fill([{ product_id: COLA, units_sold: 3, unit_price: 1.5, offer_units: 2, offer_price: 2.8 }]));
    expect(await store.list()).toEqual([]);
    // What the drawer counts of it.
    expect(saleItemTotal(request.items[0])).toBe(4.3);
    after.dispose();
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
