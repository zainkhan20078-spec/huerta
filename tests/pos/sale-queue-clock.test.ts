import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordSaleRequest } from "@/lib/contracts";
import { SaleQueue } from "@/lib/offline/sale-queue";
import { MemorySaleStore } from "@/lib/offline/sale-store";

/**
 * Decision 57: the till's own notice asks for the tablet's clock to be put right. A sale that waits
 * for its next try must not wait until that clock has caught up.
 */

const HOUR = 3_600_000;
const START = Date.parse("2026-12-28T20:00:00.000Z");
const sale: RecordSaleRequest = {
  sale_id: "00000000-0000-4000-8000-000000000001",
  shop_id: 1,
  payment_method: "cash",
  items: [{ product_id: "11111111-1111-4111-8111-111111111111", grams_sold: 1230, price_per_kg: 2.99 }],
  sold_at: new Date(START).toISOString(),
};

let network: boolean;
let sent: RecordSaleRequest[];
let skew: number;

function queueOf(autoRetry: boolean): SaleQueue {
  return new SaleQueue({
    store: new MemorySaleStore(),
    now: () => Date.now() + skew,
    autoRetry,
    fetchImpl: async (_url, init) => {
      if (!network) throw new TypeError("Failed to fetch");
      const body = JSON.parse(String(init.body)) as RecordSaleRequest;
      sent.push(body);
      return new Response(JSON.stringify({ sale_id: body.sale_id, total_amount: 3.68, duplicate: false }), { status: 200 });
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ["Date", "setTimeout", "clearTimeout"] });
  [network, sent, skew] = [false, [], 0];
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a sale waiting for its next try while somebody changes the tablet's clock", () => {
  it.each([["three hours back", -3 * HOUR], ["half a minute back", -30_000], ["an hour ahead", HOUR]])("%s: it still goes with its own timer", async (_name, change) => {
    const queue = queueOf(true);
    await queue.enqueue(sale);
    await queue.flush();
    skew = change;
    network = true;
    await vi.advanceTimersByTimeAsync(2_100);
    expect(sent).toHaveLength(1);
    expect(queue.getSnapshot()).toMatchObject({ pendingCount: 0, nextRetryAt: null });
    queue.dispose();
  });

  it("three hours back: the try every 15 seconds does not take the wait for three hours", async () => {
    const queue = queueOf(false);
    await queue.enqueue(sale);
    await queue.flush();
    skew = -3 * HOUR;
    network = true;
    expect(await queue.flush()).toMatchObject({ sent: 1, skipped: false });
  });

  it("the wait still counts while the clock is right", async () => {
    const queue = queueOf(false);
    await queue.enqueue(sale);
    await queue.flush();
    network = true;
    expect(await queue.flush()).toMatchObject({ skipped: true });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await queue.flush()).toMatchObject({ sent: 1 });
  });
});

it("says at every try what the tablet's clock reads, and never stores it", async () => {
  const queue = queueOf(false);
  skew = 3 * HOUR;
  network = true;
  await queue.enqueue(sale);
  await queue.flush();
  expect(sent[0]).toEqual({ ...sale, sent_at: new Date(START + 3 * HOUR).toISOString() });
});
