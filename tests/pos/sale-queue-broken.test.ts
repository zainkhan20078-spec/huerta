import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalStorageSaleStore } from "@/lib/offline/sale-store";
import { MemoryStorage } from "../support/memory-storage";
import { FakeServer, saleOf, Tablet, uuid, type Tab } from "../support/till-world";

/** Decision 59: a sale the server always fails on must not keep the ones behind it on the tablet. */

const [A, B, C, D, E] = [1, 2, 3, 4, 5].map(uuid);
let server: FakeServer;
let tablet: Tablet;
let tab: Tab;

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const charge = async (...numbers: number[]) => {
  for (const n of numbers) await tab.queue.enqueue(saleOf(n, new Date(Date.now() + n).toISOString()));
  void tab.queue.flush();
};
const waiting = () => tab.queue.unsentSales().map((s) => s.sale_id);

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-28T12:00:00.000Z"), toFake: ["Date", "setTimeout", "clearTimeout"] });
  server = new FakeServer();
  tablet = new Tablet(server);
  tab = tablet.open();
});
afterEach(() => {
  for (const t of [...tablet.tabs]) t.kill();
  vi.useRealTimers();
});

describe("a sale that always gets a 500", () => {
  it("is stepped over after two in a row; the others arrive in their order, once, and it stays", async () => {
    server.broken.add(A);
    await charge(1, 2, 3);
    await pass(2_100);
    expect(server.sent).toEqual([A, A, B, C]);
    expect(server.applied).toEqual([B, C]);
    expect(waiting()).toEqual([A]);
    expect(tab.queue.getSnapshot()).toMatchObject({ pendingCount: 1, failedCount: 0, stuckCount: 1, offline: false });
  });

  it("does not make the next sale wait, however long its own wait has become", async () => {
    server.broken.add(A);
    await charge(1, 2);
    await pass(10 * 60_000);
    const tries = server.sent.length;
    await charge(3);
    await pass(10);
    expect(server.sent.slice(tries)).toEqual([C]);
    expect(server.applied).toEqual([B, C]);
  });

  it("goes on being tried, once a minute at most, and arrives once with the time it was charged at", async () => {
    server.broken.add(A);
    const times: unknown[] = [];
    const answer = server.fetch;
    Object.assign(server, { fetch: (url: string, init: RequestInit) => (times.push((JSON.parse(String(init.body)) as { sold_at: string }).sold_at), answer(url, init)) });
    await charge(1, 2);
    await pass(30 * 60_000);
    expect(server.sent.filter((id) => id === A).length).toBeGreaterThan(25);
    expect(server.sent.filter((id) => id === A).length).toBeLessThan(40);
    server.broken.clear();
    await pass(61_000);
    expect(server.applied).toEqual([B, A]);
    expect(new Set(times).size).toBe(2);
    expect(waiting()).toEqual([]);
    expect(tab.queue.getSnapshot()).toMatchObject({ pendingCount: 0, stuckCount: 0, nextRetryAt: null });
    const sent = server.sent.length;
    await pass(10 * 60_000);
    expect(server.sent.length).toBe(sent);
  });

  it("is still stepped over after the page is opened again", async () => {
    server.broken.add(A);
    await charge(1, 2);
    await pass(3_000);
    tab.kill();
    tab = tablet.open();
    await charge(3);
    await pass(10);
    expect(server.applied).toEqual([B, C]);
    expect(tab.queue.getSnapshot().stuckCount).toBe(1);
  });

  it("three of them: what is behind still arrives", async () => {
    for (const id of [A, B, C]) server.broken.add(id);
    await charge(1, 2, 3, 4, 5);
    await pass(5 * 60_000);
    expect(server.applied).toEqual([D, E]);
    expect(waiting().sort()).toEqual([A, B, C]);
  });

  it("the server fails on every sale: at most three tries a run, all wait, and all arrive once it is well", async () => {
    const all = Array.from({ length: 12 }, (_, i) => i + 1);
    for (const n of all) server.broken.add(uuid(n));
    await charge(...all);
    await pass(60 * 60_000);
    expect(server.sent.length).toBeLessThan(3 * 70);
    // No other sale has passed them, so it is not theirs: the till says what it says without a network.
    expect(tab.queue.getSnapshot()).toMatchObject({ pendingCount: 12, stuckCount: 0 });
    expect(tab.queue.getSnapshot().nextRetryAt).not.toBeNull();
    server.broken.clear();
    await pass(61_000);
    expect(server.applied.slice().sort()).toEqual(all.map(uuid));
  });

  it("no answer is no fault of a sale: nothing is stepped over without a network", async () => {
    server.online = false;
    await charge(1, 2);
    await pass(5 * 60_000);
    expect(server.sent.every((id) => id === A)).toBe(true);
    server.online = true;
    await pass(61_000);
    expect(server.applied).toEqual([A, B]);
  });
});

it("the second place to store keeps what this version cannot read (M13)", async () => {
  const storage = new MemoryStorage();
  const strange = { sale_id: D, request: { items: "by a later version" } };
  storage.setItem("fruterias-pos.pendingSales", JSON.stringify([strange]));
  storage.setItem("fruterias-pos.failedSales", JSON.stringify([strange]));
  const store = new LocalStorageSaleStore(storage);
  const sale = (n: number) => ({ sale_id: uuid(n), request: saleOf(n), enqueued_at: "", attempts: 0, last_error: null });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await store.put(sale(1));
  await store.put(sale(2));
  await store.moveToFailed({ ...sale(1), failed_at: "", http_status: 422, error_code: "X", error_message: "x" });
  await store.requeueFailed(A);
  await store.remove(A);
  await store.remove(B);
  expect(await store.list()).toEqual([]);
  for (const key of ["fruterias-pos.pendingSales", "fruterias-pos.failedSales"]) expect(JSON.parse(storage.getItem(key) ?? "")).toEqual([strange]);
  vi.restoreAllMocks();
});
