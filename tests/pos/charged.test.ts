import { describe, expect, it, vi } from "vitest";
import type { RecordSaleRequest } from "@/lib/contracts";
import { ChargedLog, chargedKey } from "@/lib/offline/charged";
import { SaleQueue } from "@/lib/offline/sale-queue";
import { MemorySaleStore } from "@/lib/offline/sale-store";
import { MemoryStorage } from "../support/memory-storage";

const DAY = "2026-12-28T";
const sale = (n: number, time: string, euros: number, payment_method: "cash" | "card", shop_id: 1 | 2 = 1): RecordSaleRequest => ({
  sale_id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  shop_id,
  payment_method,
  items: [{ product_id: "11111111-1111-4111-8111-111111111111", grams_sold: 1000, price_per_kg: euros }],
  sold_at: `${DAY}${time}:00.000Z`,
});
const nine = new Date(`${DAY}21:05:00.000Z`);
const now = () => Date.parse(`${DAY}22:00:00.000Z`);

function till(storage: MemoryStorage) {
  const log = new ChargedLog(() => storage, now);
  let online = false;
  const queue = new SaleQueue({
    store: new MemorySaleStore(),
    now,
    onSent: (s) => log.add(s.request),
    fetchImpl: async (_url, init) => {
      if (!online) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ sale_id: JSON.parse(String(init.body)).sale_id, total_amount: 1, duplicate: false }));
    },
  });
  return { queue, since: () => log.since(1, nine, queue.unsentSales()), connect: () => (online = true) };
}

describe("what this tablet has charged since a time", () => {
  it("is the same while the sales wait, once they are sent, and after the page is loaded again", async () => {
    const storage = new MemoryStorage();
    const { queue, since, connect } = till(storage);
    await queue.enqueue(sale(1, "21:01", 9.99, "cash"));
    await queue.enqueue(sale(2, "21:06", 5.2, "cash"));
    await queue.enqueue(sale(3, "21:08", 3, "card"));
    await queue.enqueue(sale(4, "21:09", 7, "cash", 2)); // another shop
    const expected = { count: 2, total: 8.2, cash: 5.2, bizum: 0 };
    expect(since()).toEqual(expected);
    connect();
    await queue.flush({ force: true });
    expect(queue.unsentSales()).toEqual([]);
    expect(since()).toEqual(expected);
    expect(till(storage).since()).toEqual(expected);
  });

  it("counts a sale once that is in the queue and in the log, as after a crash between the two", () => {
    const log = new ChargedLog(() => new MemoryStorage(), now);
    const request = sale(1, "21:06", 5.2, "cash");
    log.add(request);
    log.add(request);
    const waiting = { sale_id: request.sale_id, request, enqueued_at: "", attempts: 0, last_error: null };
    expect(log.since(1, nine, [waiting])).toEqual({ count: 1, total: 5.2, cash: 5.2, bizum: 0 });
  });

  it("forgets after two days, and survives a full or spoilt storage", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const storage = new MemoryStorage();
    storage.setItem(chargedKey(1), "{not json");
    const log = new ChargedLog(() => storage, now);
    log.add({ ...sale(1, "21:06", 1, "cash"), sold_at: "2026-12-26T21:59:00.000Z" });
    log.add(sale(2, "21:06", 2, "cash"));
    expect(JSON.parse(storage.getItem(chargedKey(1)) ?? "")).toHaveLength(1);
    storage.full = true;
    log.add(sale(3, "21:07", 3, "card"));
    expect(log.since(1, nine, [])).toEqual({ count: 2, total: 5, cash: 2, bizum: 0 });
    vi.restoreAllMocks();
  });
});
