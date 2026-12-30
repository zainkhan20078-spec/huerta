import { emptyDay } from "@/lib/closing/closing-day";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Product, StockTransfer } from "@/lib/contracts";
import { stockGrams } from "@/lib/pos/catalog";
import { INVENTORY_ENDPOINT, LiveCatalogStore } from "@/lib/pos/live-catalog-store";
import type { PosInventoryResponse } from "@/lib/pos/schemas";
import type { Database } from "@/lib/supabase/database.types";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const T1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function product(id: string, name: string, patch: Partial<Product> = {}): Product {
  return {
    id,
    name,
    category_bracket: "Hortaliza",
    image_url: null,
    default_crate_weight_grams: 10_000,
    current_retail_price_per_kg: 2.99,
    is_promo: false,
    is_active: true,
    updated_at: "2026-12-16T08:00:00.000Z",
    ...patch,
  };
}

function transfer(patch: Partial<StockTransfer> = {}): StockTransfer {
  return {
    id: T1,
    from_shop_id: 3,
    to_shop_id: 1,
    product_id: A,
    crates_requested: 2,
    grams_amount: 20_000,
    status: "pending",
    requested_at: "2026-12-16T09:00:00.000Z",
    resolved_at: null,
    requested_by: "Caja Shop 1",
    resolution_note: null,
    ...patch,
  };
}

describe("the poll of a till that knows its shop", () => {
  const answers = (...polls: object[]) => {
    const urls: string[] = [];
    const waiting: (() => void)[] = [];
    const fetchImpl = async (url: string) => {
      const poll = polls[Math.min(urls.length, polls.length - 1)];
      urls.push(url);
      await new Promise<void>((resolve) => waiting.push(resolve));
      return new Response(JSON.stringify({ ...BASE, ...poll }), { status: 200 });
    };
    return { urls, fetchImpl, answer: () => waiting.shift()?.() };
  };
  const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("asks for its shop, keeps goods by unit apart, and hands on when it started", async () => {
    const unit = { shop_id: 1, product_id: B, remaining_units: 6 };
    const { urls, fetchImpl, answer } = answers({ inventory: [...BASE.inventory, unit], server_time: "2026-12-28T20:00:00Z" });
    let clock = 7;
    const arrived = vi.fn();
    const store = new LiveCatalogStore(BASE, { fetchImpl, shopId: 1, polls: { started: () => clock, arrived } });
    store.start();
    const poll = store.reconcile();
    clock = 8;
    answer();
    await poll;
    expect(urls).toEqual([`${INVENTORY_ENDPOINT}?v=2&shop=1`]);
    expect(arrived).toHaveBeenCalledExactlyOnceWith(7, expect.objectContaining({ server_time: "2026-12-28T20:00:00Z", inventory: [...BASE.inventory, unit] }));
    const snapshot = store.getSnapshot();
    expect([snapshot.products.length, snapshot.units[`1:${B}`], snapshot.inventory[`1:${B}`]]).toEqual([2, 6, undefined]);
    store.stop();
  });

  it("says when the poll that brought the closing was sent, not when it arrived", async () => {
    const closing = { today: "2026-12-28", previous_day: "2026-12-26", opening_days_set: true, days: [emptyDay(NONE, "2026-12-26"), emptyDay(NONE, "2026-12-28")], count_candidates: [], counted_before: [], waiting: [], crate_grams: [], days_without_total: [], scale_totals: [] };
    const { fetchImpl, answer } = answers({ closing }, {});
    let now = 100;
    const store = new LiveCatalogStore(BASE, { fetchImpl, shopId: 1, now: () => now });
    store.start();
    expect(store.getSnapshot().polledAt).toBeNull();
    const first = store.reconcile();
    now = 900;
    answer();
    await first;
    expect(store.getSnapshot()).toMatchObject({ polledAt: 100, lastSyncAt: 900 });
    // A poll without a closing leaves the old one, and its time.
    const second = store.reconcile();
    answer();
    await second;
    expect(store.getSnapshot().polledAt).toBe(100);
    store.stop();
    // Opened without a network, from a page drawn long ago: its closing is as old as the page.
    expect(new LiveCatalogStore({ ...BASE, closing } as typeof BASE, { now: () => now, drawnAt: 40 }).getSnapshot()).toMatchObject({ polledAt: 40, lastSyncAt: null });
  });

  it("refresh() is a poll that starts after it was asked for, and one for everybody who asks meanwhile", async () => {
    const { urls, fetchImpl, answer } = answers({});
    const store = new LiveCatalogStore(BASE, { fetchImpl, shopId: 1 });
    store.start();
    const running = store.reconcile();
    const done = vi.fn();
    const both = Promise.all([store.refresh(), store.refresh()]).then(done);
    answer();
    await running;
    await turn();
    expect([urls.length, done.mock.calls.length]).toEqual([2, 0]);
    answer();
    await both;
    expect(urls).toHaveLength(2);
    store.stop();
  });
});

const NONE = { count_candidates: [], days: [] } as unknown as Parameters<typeof emptyDay>[0];
const BASE: PosInventoryResponse = {
  products: [product(A, "Tomate"), product(B, "Lechuga")],
  inventory: [{ shop_id: 1, product_id: A, remaining_grams: 10_000, remaining_crates: 1 }],
  max_ledger_id: 100,
  transfers: [transfer()],
};

type Payload = { eventType: string; new: unknown; old: unknown };

/** Minimal Realtime client: records the postgres_changes handlers per table and the status callback. */
function fakeRealtime() {
  const handlers = new Map<string, (p: Payload) => void>();
  let onStatus: (status: string) => void = () => undefined;
  const channel = {
    on(_type: string, filter: { table: string }, cb: (p: Payload) => void) {
      handlers.set(filter.table, cb);
      return channel;
    },
    subscribe(cb: (status: string) => void) {
      onStatus = cb;
      return channel;
    },
  };
  const client = { channel: () => channel, removeChannel: async () => "ok" as const };
  return {
    client: client as unknown as SupabaseClient<Database>,
    status: (s: string) => onStatus(s),
    emit: (table: string, payload: Payload) => {
      const h = handlers.get(table);
      if (!h) throw new Error(`no handler for ${table}`);
      h(payload);
    },
  };
}

/** fetch whose GET /api/pos/inventory answers only when the test releases it. */
function deferredFetch() {
  const pending: Array<(r: Response) => void> = [];
  const fetchImpl = async (url: string): Promise<Response> => {
    expect(url).toBe(INVENTORY_ENDPOINT);
    return new Promise<Response>((resolve) => pending.push(resolve));
  };
  return {
    fetchImpl,
    get pendingCount() {
      return pending.length;
    },
    respond(body: PosInventoryResponse) {
      const r = pending.shift();
      if (!r) throw new Error("no request in flight");
      r(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    },
  };
}

const flushMicrotasks = () => new Promise<void>((r) => setTimeout(r, 0));

let stores: LiveCatalogStore[] = [];
afterEach(() => {
  for (const s of stores) s.stop();
  stores = [];
  vi.restoreAllMocks();
});

function setup() {
  const rt = fakeRealtime();
  const net = deferredFetch();
  const store = new LiveCatalogStore(BASE, { getClient: () => rt.client, realtimeAvailable: () => true, fetchImpl: net.fetchImpl, now: () => 1 });
  stores.push(store);
  store.start();
  return { rt, net, store };
}

it("a ledger row that happened more than a minute ago is not subtracted: the till asks for the stock (DB31)", () => {
  const { rt, net, store } = setup();
  const row = (id: number, secondsAgo: number) => ({ eventType: "INSERT", new: { id, shop_id: 1, product_id: A, grams_delta: -1_000, happened_at: new Date(Date.now() - secondsAgo * 1000).toISOString() }, old: {} });
  rt.emit("inventory_ledger", row(101, 5));
  expect([stockGrams(store.getSnapshot().inventory, 1, A), net.pendingCount]).toEqual([9_000, 0]);
  rt.emit("inventory_ledger", row(102, 3_600));
  expect([stockGrams(store.getSnapshot().inventory, 1, A), net.pendingCount]).toEqual([9_000, 1]);
});

describe("LiveCatalogStore reconciliation vs Realtime", () => {
  it("a snapshot read before a publish/approval committed does not undo the Realtime changes received meanwhile", async () => {
    const { rt, net, store } = setup();
    rt.status("SUBSCRIBED"); // starts a reconciliation
    expect(net.pendingCount).toBe(1);

    // While it is in flight: price drop, transfer approved, Lechuga deactivated.
    rt.emit("products", { eventType: "UPDATE", new: product(A, "Tomate", { current_retail_price_per_kg: 1.99, updated_at: "2026-12-16T09:00:00.000Z" }), old: {} });
    rt.emit("stock_transfers", { eventType: "UPDATE", new: transfer({ status: "approved", resolved_at: "2026-12-16T09:00:00.000Z" }), old: {} });
    rt.emit("products", { eventType: "UPDATE", new: product(B, "Lechuga", { is_active: false, updated_at: "2026-12-16T09:00:00.000Z" }), old: {} });
    expect(store.getSnapshot().products.map((p) => p.current_retail_price_per_kg)).toEqual([1.99]);

    // The stale snapshot lands afterwards.
    net.respond(BASE);
    await flushMicrotasks();
    const s = store.getSnapshot();
    expect(s.lastSyncAt).toBe(1);
    expect(s.products.map((p) => [p.name, p.current_retail_price_per_kg])).toEqual([["Tomate", 1.99]]);
    expect(s.transfers.map((t) => t.status)).toEqual(["approved"]);
  });

  it("changes received before the request started are not replayed: a newer snapshot is authoritative", async () => {
    const { rt, net, store } = setup();
    // Arrives (and is applied) before any reconciliation is in flight.
    rt.emit("products", { eventType: "UPDATE", new: product(B, "Lechuga", { current_retail_price_per_kg: 0.99, updated_at: "2026-12-16T09:00:00.000Z" }), old: {} });
    rt.status("SUBSCRIBED");
    // The server has since deactivated Lechuga (its event is still on the way).
    net.respond({ ...BASE, products: [product(A, "Tomate")] });
    await flushMicrotasks();
    expect(store.getSnapshot().products.map((p) => p.name)).toEqual(["Tomate"]);
  });

  it("applyLedger shows a till's own movement at once and the Realtime INSERT is not counted again", async () => {
    const { rt, net, store } = setup();
    store.applyLedger({ id: 101, shop_id: 1, product_id: A, grams_delta: -1_250 });
    expect(stockGrams(store.getSnapshot().inventory, 1, A)).toBe(8_750);
    rt.emit("inventory_ledger", { eventType: "INSERT", new: { id: 101, shop_id: 1, product_id: A, grams_delta: -1_250 }, old: {} });
    expect(stockGrams(store.getSnapshot().inventory, 1, A)).toBe(8_750);

    // A snapshot that predates the row replays it; one that contains it does not.
    rt.status("SUBSCRIBED");
    net.respond(BASE);
    await flushMicrotasks();
    expect(stockGrams(store.getSnapshot().inventory, 1, A)).toBe(8_750);
  });
});

/** DECISIONS 97: a till of this version may still be open when a later one publishes goods sold by the unit. */
it("takes no tile from Realtime for a product sold by the unit, which this version cannot sell", () => {
  const { rt, store } = setup();
  const before = store.getSnapshot().products;
  const C = "33333333-3333-4333-8333-333333333333";
  rt.emit("products", { eventType: "INSERT", new: product(C, "Refresco de cola", { sold_by: "unit", current_retail_price_per_kg: 0 }), old: {} });
  expect(store.getSnapshot().products).toEqual(before);
});

describe("LiveCatalogStore feature switches", () => {
  const off = (key: string, shop_id: number | null) => ({ key, shop_id, enabled: false });
  const full: PosInventoryResponse = { ...BASE, inventory: [...BASE.inventory, { shop_id: 2, product_id: A, remaining_grams: 5_000, remaining_crates: 0.5 }], features: [] };

  function storeWith(initial: PosInventoryResponse, answers: PosInventoryResponse[]) {
    const store = new LiveCatalogStore(initial, { getClient: () => null, fetchImpl: async () => new Response(JSON.stringify(answers.shift()), { status: 200 }), now: () => 1, shopId: 1 });
    stores.push(store);
    store.start();
    return store;
  }

  it("carries them with the stock and keeps the same object while they do not change", async () => {
    const changed = { ...full, features: [off("waste", 1)] };
    const store = storeWith(full, [full, changed, { ...BASE }]);
    const first = store.getSnapshot().features;
    await store.reconcile();
    expect(store.getSnapshot().features).toBe(first);
    await store.reconcile();
    expect(store.getSnapshot().features).toEqual([off("waste", 1)]);
    // A poll without them (the database could not say) changes nothing.
    await store.reconcile();
    expect(store.getSnapshot().features).toEqual([off("waste", 1)]);
  });

  it("keeps what a switch withholds on screen until the till applies it", async () => {
    const withheld: PosInventoryResponse = { ...BASE, transfers: [], features: [off("other_shop_stock", 1)] };
    const store = storeWith(full, [withheld]);
    await store.reconcile();
    const after = store.getSnapshot();
    expect(stockGrams(after.inventory, 2, A)).toBe(5_000);
    expect(after.transfers).toHaveLength(1);
    expect(after.features).toEqual([off("other_shop_stock", 1)]);
  });
});

describe("LiveCatalogStore reconciliation failures", () => {
  function storeWith(fetchImpl: (url: string) => Promise<Response>) {
    const store = new LiveCatalogStore(BASE, { getClient: () => null, fetchImpl, now: () => 1 });
    stores.push(store);
    store.start();
    return store;
  }

  it("keeps the stock it has and reports an expired session as a session error (the till offers the PIN)", async () => {
    const store = storeWith(async () => new Response(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } }), { status: 401 }));
    await store.reconcile();
    const s = store.getSnapshot();
    expect(s.syncError).toEqual({ code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." });
    expect(s.lastSyncAt).toBeNull();
    expect(stockGrams(s.inventory, 1, A)).toBe(10_000);
  });

  it("says the stock may be stale when there is no connection, and clears the error once a snapshot arrives", async () => {
    let online = false;
    const store = storeWith(async () => {
      if (!online) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(BASE), { status: 200 });
    });
    await store.reconcile();
    expect(store.getSnapshot().syncError).toEqual({ code: "NETWORK", message: "Sin conexión: el stock puede no estar actualizado." });
    online = true;
    await store.reconcile();
    expect(store.getSnapshot()).toMatchObject({ syncError: null, lastSyncAt: 1 });
  });

  it("treats a server error or a malformed snapshot as a retry", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down = storeWith(async () => new Response("<html>bad gateway</html>", { status: 502 }));
    await down.reconcile();
    expect(down.getSnapshot().syncError).toEqual({ code: "SYNC_FAILED", message: "No se pudo actualizar el stock. Reintentando…" });
    const malformed = storeWith(async () => new Response(JSON.stringify({ products: "nope" }), { status: 200 }));
    await malformed.reconcile();
    expect(malformed.getSnapshot().syncError).toEqual({ code: "SYNC_FAILED", message: "No se pudo actualizar el stock. Reintentando…" });
  });
});
