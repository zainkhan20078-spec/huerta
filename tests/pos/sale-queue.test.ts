import { describe, expect, it, vi } from "vitest";
import type { RecordSaleRequest } from "@/lib/contracts";
import { backoffDelay, classifySyncResult, INITIAL_QUEUE_SNAPSHOT, SALE_QUEUE_LOCK, SALES_ENDPOINT, SaleQueue, type SaleQueueSnapshot } from "@/lib/offline/sale-queue";
import { LocalStorageSaleStore, MemorySaleStore, type QueuedSale } from "@/lib/offline/sale-store";
import { chargedText, queuePill, retryReport } from "@/lib/offline/sync-status";

const PRODUCT = "11111111-1111-4111-8111-111111111111";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
}

function sale(n: number, soldAt: string): RecordSaleRequest {
  return {
    sale_id: uuid(n),
    shop_id: 1,
    payment_method: "cash",
    items: [{ product_id: PRODUCT, grams_sold: 1230, price_per_kg: 2.99 }],
    sold_at: soldAt,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function ack(saleId: string, duplicate = false): Response {
  return json(200, { sale_id: saleId, total_amount: 3.68, duplicate });
}

type Responder = (body: RecordSaleRequest) => Response | Promise<Response>;

function fakeFetch(responder: Responder) {
  const calls: RecordSaleRequest[] = [];
  const impl = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(SALES_ENDPOINT);
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal); // every send has a deadline
    const body = JSON.parse(String(init.body)) as RecordSaleRequest;
    calls.push(body);
    return responder(body);
  });
  return { impl, calls };
}

const NOW = Date.parse("2026-12-16T12:00:00.000Z");

function makeQueue(responder: Responder, now = () => NOW) {
  const store = new MemorySaleStore();
  const f = fakeFetch(responder);
  const queue = new SaleQueue({ store, fetchImpl: f.impl, now });
  return { queue, store, fetch: f };
}

describe("classifySyncResult", () => {
  it.each([
    [200, "done"],
    [201, "done"],
    [408, "retry"],
    [425, "retry"],
    [429, "retry"],
    [500, "retry"],
    [502, "retry"],
    [503, "retry"],
    [400, "failed"],
    [409, "failed"],
    [422, "failed"],
    [401, "auth"],
    // 403 = this sale belongs to a shop the session cannot write to: park it, do not block the queue.
    [403, "failed"],
  ] as const)("%s -> %s", (input, expected) => {
    expect(classifySyncResult(input)).toBe(expected);
  });
});

describe("backoffDelay", () => {
  it("doubles from 2 s and caps at 60 s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(backoffDelay)).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
    expect(backoffDelay(0)).toBe(0);
  });
});

describe("SaleQueue", () => {
  it("sends pending sales one by one in sold_at order and removes acknowledged ones", async () => {
    const { queue, store, fetch } = makeQueue((b) => ack(b.sale_id));
    await queue.enqueue(sale(3, "2026-12-16T10:03:00.000Z"));
    await queue.enqueue(sale(1, "2026-12-16T10:01:00.000Z"));
    await queue.enqueue(sale(2, "2026-12-16T10:02:00+01:00")); // 09:02Z: earliest
    expect(queue.getSnapshot().pendingCount).toBe(3);

    const r = await queue.flush();
    expect(r).toMatchObject({ sent: 3, failed: 0, stoppedBy: null });
    expect(fetch.calls.map((c) => c.sale_id)).toEqual([uuid(2), uuid(1), uuid(3)]);
    expect(await store.list()).toEqual([]);
    expect(queue.getSnapshot()).toMatchObject({ pendingCount: 0, failedCount: 0, syncing: false, offline: false });
    expect(queue.getSnapshot().lastSyncedAt).toBe(NOW);
  });

  it("treats a duplicate replay (200, duplicate:true) as delivered", async () => {
    const { queue, store } = makeQueue((b) => ack(b.sale_id, true));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await queue.flush();
    expect(await store.list()).toEqual([]);
  });

  it("parks permanently rejected sales (400/409/422) in failedSales and continues", async () => {
    const { queue, store, fetch } = makeQueue((b) =>
      b.sale_id === uuid(1) ? json(422, { error: { code: "UNKNOWN_PRODUCT", message: "Un producto del ticket ya no existe." } }) : ack(b.sale_id),
    );
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await queue.enqueue(sale(2, "2026-12-16T10:01:00.000Z"));
    const r = await queue.flush();
    expect(r).toMatchObject({ sent: 1, failed: 1, stoppedBy: null });
    expect(fetch.calls).toHaveLength(2);
    const failed = await store.listFailed();
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ sale_id: uuid(1), http_status: 422, error_code: "UNKNOWN_PRODUCT", error_message: "Un producto del ticket ya no existe." });
    expect(queue.getSnapshot()).toMatchObject({ pendingCount: 0, failedCount: 1 });
  });

  it("keeps the sale and stops on a network error, then backs off", async () => {
    let t = Date.parse("2026-12-16T12:00:00.000Z");
    let online = false;
    const { queue, store, fetch } = makeQueue(
      (b) => {
        if (!online) throw new TypeError("Failed to fetch");
        return ack(b.sale_id);
      },
      () => t,
    );
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await queue.enqueue(sale(2, "2026-12-16T10:01:00.000Z"));

    const r = await queue.flush();
    expect(r.stoppedBy).toBe("retry");
    expect(fetch.calls).toHaveLength(1); // stopped after the first failure
    expect(queue.getSnapshot()).toMatchObject({ pendingCount: 2, offline: true, nextRetryAt: t + 2_000 });
    expect((await store.list()).find((s) => s.sale_id === uuid(1))?.attempts).toBe(1);

    // Within the backoff window a normal flush is skipped.
    expect((await queue.flush()).skipped).toBe(true);
    expect(fetch.calls).toHaveLength(1);

    // Second failure doubles the delay.
    t += 2_000;
    await queue.flush();
    expect(queue.getSnapshot().nextRetryAt).toBe(t + 4_000);

    // Back online: a forced flush ("online" event) ignores the window and drains everything.
    online = true;
    const ok = await queue.flush({ force: true });
    expect(ok).toMatchObject({ sent: 2, stoppedBy: null });
    expect(queue.getSnapshot()).toMatchObject({ pendingCount: 0, offline: false, nextRetryAt: null });
  });

  it("retries 5xx / 429 without marking the device offline", async () => {
    const { queue } = makeQueue(() => json(503, { error: { code: "NOT_CONFIGURED", message: "x" } }));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    const r = await queue.flush();
    expect(r.stoppedBy).toBe("retry");
    expect(queue.getSnapshot()).toMatchObject({ pendingCount: 1, offline: false });
  });

  it("does not trust a 2xx without a matching acknowledgement (e.g. a login page after a redirect)", async () => {
    const { queue, store } = makeQueue(() => new Response("<html>login</html>", { status: 200 }));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    const r = await queue.flush();
    expect(r.stoppedBy).toBe("retry");
    expect(await store.list()).toMatchObject([{ sale_id: uuid(1), attempts: 1, last_error: "INVALID_ACK" }]);
    expect(queue.getSnapshot().offline).toBe(false);

    const other = makeQueue(() => ack(uuid(99)));
    await other.queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    expect((await other.queue.flush()).stoppedBy).toBe("retry");
    expect(await other.store.list()).toMatchObject([{ sale_id: uuid(1), last_error: "INVALID_ACK" }]);
  });

  it("parks a 4xx without the error envelope with the generic Spanish message", async () => {
    const { queue, store } = makeQueue(() => new Response("<html>bad request</html>", { status: 400 }));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    expect(await queue.flush()).toMatchObject({ sent: 0, failed: 1, stoppedBy: null });
    expect((await store.listFailed())[0]).toMatchObject({ http_status: 400, error_code: "HTTP_400", error_message: "El servidor ha devuelto un error (400). Inténtalo de nuevo." });
  });

  it("stops on 401 and surfaces the auth error until a forced flush", async () => {
    let status = 401;
    const { queue, store, fetch } = makeQueue((b) => (status === 401 ? json(401, { error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } }) : ack(b.sale_id)));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await queue.enqueue(sale(2, "2026-12-16T10:01:00.000Z"));
    const r = await queue.flush();
    expect(r.stoppedBy).toBe("auth");
    expect(fetch.calls).toHaveLength(1);
    expect(queue.getSnapshot().authError).toBe(true);
    expect(await store.list()).toHaveLength(2);
    expect(queuePill(queue.getSnapshot(), true)).toMatchObject({ tone: "error", label: "Sesión caducada: 2 ventas por enviar", action: "login" });

    expect((await queue.flush()).skipped).toBe(true);
    status = 200;
    await queue.flush({ force: true });
    expect(queue.getSnapshot()).toMatchObject({ authError: false, pendingCount: 0 });
  });

  it("resume() (the till remounting after the PIN was re-entered) forces one delivery and clears the stale auth error", async () => {
    let sessionValid = false;
    const { queue, store, fetch } = makeQueue((b) =>
      sessionValid ? ack(b.sale_id) : json(401, { error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } }),
    );
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await queue.flush();
    expect(queue.getSnapshot().authError).toBe(true);

    // Same singleton after the client-side navigation back from /login: unforced flushes stay skipped…
    sessionValid = true;
    expect((await queue.flush()).skipped).toBe(true);
    await queue.enqueue(sale(2, "2026-12-16T10:05:00.000Z"));
    expect((await queue.flush()).skipped).toBe(true);

    // …but the mount-time resume() delivers everything.
    const r = await queue.resume();
    expect(r).toMatchObject({ sent: 2, stoppedBy: null, skipped: false });
    expect(await store.list()).toEqual([]);
    expect(queue.getSnapshot()).toMatchObject({ authError: false, pendingCount: 0 });
    expect(fetch.calls.map((c) => c.sale_id)).toEqual([uuid(1), uuid(1), uuid(2)]);
  });

  it("resume() with a still-expired session just shows the auth error again", async () => {
    const { queue, store } = makeQueue(() => json(401, { error: { code: "UNAUTHENTICATED", message: "x" } }));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    expect((await queue.resume()).stoppedBy).toBe("auth");
    expect(queue.getSnapshot()).toMatchObject({ authError: true, pendingCount: 1 });
    expect(await store.list()).toHaveLength(1);
  });

  it("a 403 for one queued sale (tablet re-paired to another shop) is parked and newer sales still sync", async () => {
    const shop1Old = { ...sale(1, "2026-12-16T09:00:00.000Z"), shop_id: 1 as const };
    const shop2New = { ...sale(2, "2026-12-16T10:00:00.000Z"), shop_id: 2 as const };
    const { queue, store, fetch } = makeQueue((b) =>
      b.shop_id === 1 ? json(403, { error: { code: "FORBIDDEN", message: "Este dispositivo no tiene acceso a esta tienda." } }) : ack(b.sale_id),
    );
    await queue.enqueue(shop2New);
    await queue.enqueue(shop1Old);

    const r = await queue.flush();
    expect(r).toMatchObject({ sent: 1, failed: 1, stoppedBy: null });
    expect(fetch.calls.map((c) => c.sale_id)).toEqual([uuid(1), uuid(2)]); // oldest first, then continues
    expect(queue.getSnapshot()).toMatchObject({ authError: false, pendingCount: 0, failedCount: 1 });
    const failed = await store.listFailed();
    expect(failed[0]).toMatchObject({ sale_id: uuid(1), http_status: 403, error_code: "FORBIDDEN", error_message: "Este dispositivo no tiene acceso a esta tienda." });
    expect(queuePill(queue.getSnapshot(), true)).toMatchObject({ label: "1 venta sin enviar: revisar", action: "failed" });
  });

  it("enqueue resolves only after the durable write", async () => {
    const store = new MemorySaleStore();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const put = store.put.bind(store);
    store.put = async (s: QueuedSale) => {
      await gate;
      await put(s);
    };
    const queue = new SaleQueue({ store });
    let done = false;
    const p = queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z")).then(() => {
      done = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(done).toBe(false);
    release();
    await p;
    expect(done).toBe(true);
    expect(await store.list()).toHaveLength(1);
  });

  it("rejects enqueue when storage fails (the ticket must not be cleared)", async () => {
    const store = new MemorySaleStore();
    store.put = async () => {
      throw new DOMException("quota", "QuotaExceededError");
    };
    const queue = new SaleQueue({ store });
    await expect(queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"))).rejects.toThrow();
  });

  it("serialises sends through navigator.locks and coalesces concurrent flushes", async () => {
    const lockNames: string[] = [];
    const locks = {
      request: vi.fn(async (name: string, cb: (lock: Lock | null) => unknown) => {
        lockNames.push(name);
        return cb(null);
      }),
    } as unknown as Pick<LockManager, "request">;
    const store = new MemorySaleStore();
    const f = fakeFetch((b) => ack(b.sale_id));
    const queue = new SaleQueue({ store, fetchImpl: f.impl, locks });
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    const [a, b] = await Promise.all([queue.flush(), queue.flush()]);
    expect(a).toBe(b);
    expect(lockNames).toEqual([SALE_QUEUE_LOCK]);
    expect(f.calls).toHaveLength(1);
  });

  it("does not resend a sale another tab already delivered", async () => {
    const store = new MemorySaleStore();
    const f = fakeFetch((b) => ack(b.sale_id));
    const tabA = new SaleQueue({ store, fetchImpl: f.impl });
    const tabB = new SaleQueue({ store, fetchImpl: f.impl });
    await tabA.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await tabA.flush();
    await tabB.flush();
    expect(f.calls).toHaveLength(1);
  });

  it("retryFailed puts a failed sale back and sends it; discardFailed removes it", async () => {
    let reject = true;
    const { queue, store } = makeQueue((b) => (reject ? json(409, { error: { code: "SALE_ID_CONFLICT", message: "x" } }) : ack(b.sale_id)));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await queue.enqueue(sale(2, "2026-12-16T10:01:00.000Z"));
    await queue.flush();
    expect(queue.getSnapshot().failedCount).toBe(2);

    reject = false;
    await queue.retryFailed(uuid(1));
    expect(queue.getSnapshot()).toMatchObject({ failedCount: 1, pendingCount: 0 });

    await queue.discardFailed(uuid(2));
    expect(queue.getSnapshot().failedCount).toBe(0);
    expect(await store.listFailed()).toEqual([]);
  });

  it("knows what became of the last sale: waiting, then sent, and sent it stays when the network drops", async () => {
    let up = false;
    const { queue } = makeQueue((body) => {
      if (!up) throw new TypeError("Failed to fetch");
      return ack(body.sale_id);
    });
    expect(queue.getSnapshot().lastSale).toBeNull();
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(1), fate: "waiting" });
    await queue.flush();
    expect(queue.getSnapshot()).toMatchObject({ offline: true, lastSale: { fate: "waiting" } });
    up = true;
    await queue.flush({ force: true });
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(1), fate: "sent" });
    up = false;
    await queue.flush({ force: true });
    await queue.refresh();
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(1), fate: "sent" });
    // It is the last one's: an older sale that still waits does not change it, nor the other way round.
    await queue.enqueue(sale(2, "2026-12-16T10:05:00.000Z"));
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(2), fate: "waiting" });
  });

  it("knows a sale the server refused, one that staff send again, and one they discard", async () => {
    let status = 422;
    const { queue } = makeQueue((body) => (status === 200 ? ack(body.sale_id) : json(status, { error: { code: "INVALID_PAYLOAD", message: "Venta no válida" } })));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    await queue.flush();
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(1), fate: "rejected" });
    status = 200;
    await queue.retryFailed(uuid(1));
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(1), fate: "sent" });
    status = 422;
    await queue.enqueue(sale(2, "2026-12-16T10:05:00.000Z"));
    await queue.flush();
    await queue.discardFailed(uuid(2));
    // It is on no list now, but nobody has it: never "sent".
    expect(queue.getSnapshot().lastSale).toBeNull();
  });

  it("knows that another tab sent the last sale, or had it refused", async () => {
    const { queue, store } = makeQueue(() => ack("never asked"));
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    const [queued] = await store.list();
    await store.moveToFailed({ ...queued, failed_at: "2026-12-16T10:00:01.000Z", http_status: 422, error_code: "INVALID_PAYLOAD", error_message: "Venta no válida" });
    await queue.refresh();
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(1), fate: "rejected" });
    await queue.enqueue(sale(2, "2026-12-16T10:05:00.000Z"));
    await store.remove(uuid(2));
    await queue.refresh();
    expect(queue.getSnapshot().lastSale).toEqual({ id: uuid(2), fate: "sent" });
  });

  it("notifies subscribers on changes", async () => {
    const { queue } = makeQueue((b) => ack(b.sale_id));
    const listener = vi.fn();
    const unsubscribe = queue.subscribe(listener);
    await queue.enqueue(sale(1, "2026-12-16T10:00:00.000Z"));
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });
});

describe("LocalStorageSaleStore (fallback)", () => {
  function fakeStorage(): Storage {
    const m = new Map<string, string>();
    return {
      get length() {
        return m.size;
      },
      clear: () => m.clear(),
      getItem: (k: string) => m.get(k) ?? null,
      key: (i: number) => [...m.keys()][i] ?? null,
      removeItem: (k: string) => {
        m.delete(k);
      },
      setItem: (k: string, v: string) => {
        m.set(k, v);
      },
    };
  }

  it("round-trips pending and failed sales and skips corrupted entries", async () => {
    const storage = fakeStorage();
    const store = new LocalStorageSaleStore(storage);
    const q: QueuedSale = { sale_id: uuid(1), request: sale(1, "2026-12-16T10:00:00.000Z"), enqueued_at: "2026-12-16T10:00:01.000Z", attempts: 0, last_error: null };
    await store.put(q);
    await store.put({ ...q, sale_id: uuid(2), request: sale(2, "2026-12-16T10:00:00.000Z") });
    storage.setItem("fruterias-pos.pendingSales", JSON.stringify([...JSON.parse(storage.getItem("fruterias-pos.pendingSales") ?? "[]"), { junk: true }]));
    expect((await store.list()).map((s) => s.sale_id)).toEqual([uuid(1), uuid(2)]);

    await store.moveToFailed({ ...q, failed_at: "2026-12-16T10:05:00.000Z", http_status: 422, error_code: "X", error_message: "y" });
    expect((await store.list()).map((s) => s.sale_id)).toEqual([uuid(2)]);
    expect((await store.listFailed()).map((s) => s.sale_id)).toEqual([uuid(1)]);

    const requeued = await store.requeueFailed(uuid(1));
    expect(requeued?.attempts).toBe(0);
    expect(await store.listFailed()).toEqual([]);
    expect((await store.list()).map((s) => s.sale_id).sort()).toEqual([uuid(1), uuid(2)]);
  });

  it("survives a corrupted JSON blob", async () => {
    const storage = fakeStorage();
    storage.setItem("fruterias-pos.pendingSales", "{not json");
    const store = new LocalStorageSaleStore(storage);
    expect(await store.list()).toEqual([]);
  });
});

describe("retryReport", () => {
  const result = { sent: 0, failed: 0, stoppedBy: null, skipped: false } as const;

  it("says what a Reintentar achieved", () => {
    expect(retryReport({ ...result, sent: 1 })).toEqual({ tone: "success", text: "1 venta enviada al servidor." });
    expect(retryReport({ ...result, sent: 3 })).toEqual({ tone: "success", text: "3 ventas enviadas al servidor." });
    expect(retryReport({ ...result, failed: 1 })).toEqual({ tone: "error", text: "El servidor ha vuelto a rechazar 1 venta." });
    expect(retryReport({ ...result, sent: 1, failed: 2 })).toEqual({ tone: "error", text: "El servidor ha vuelto a rechazar 2 ventas." });
    expect(retryReport({ ...result, stoppedBy: "retry" })).toEqual({ tone: "warn", text: "Sin conexión con el servidor: la venta queda pendiente y se enviará sola." });
    expect(retryReport({ ...result, stoppedBy: "auth" })).toEqual({ tone: "warn", text: "Sesión caducada: la venta se enviará cuando introduzcas el PIN." });
    expect(retryReport(result)).toEqual({ tone: "success", text: "No quedaba ninguna venta por enviar." });
  });
});

describe("chargedText", () => {
  const after = (fate: "waiting" | "sent" | "rejected", over: Partial<SaleQueueSnapshot> = {}) => ({ ...INITIAL_QUEUE_SNAPSHOT, pendingCount: fate === "waiting" ? 1 : 0, failedCount: fate === "rejected" ? 1 : 0, lastSale: { id: uuid(1), fate }, ...over });

  it("follows the sale and not the network once the server has answered", () => {
    for (const online of [true, false]) {
      for (const over of [{}, { offline: true }, { nextRetryAt: NOW }, { authError: true }]) {
        expect(chargedText(after("sent", over), online)).toBe("Venta guardada.");
        expect(chargedText(after("rejected", over), online)).toBe("El servidor la ha rechazado. Toca «revisar» arriba.");
      }
    }
  });

  it("says of a sale that waits what the pill says of it", () => {
    const later = "Se enviará cuando vuelva la conexión.";
    expect(chargedText(after("waiting"), false)).toBe(later);
    // The Wi-Fi is there, but not the server behind it.
    expect(chargedText(after("waiting", { offline: true }), true)).toBe(later);
    // The server answers, with a fault: the network is not to blame, and the sale is on the tablet.
    expect(chargedText(after("waiting", { nextRetryAt: NOW }), true)).toBe("Venta guardada.");
    expect(chargedText(after("waiting", { authError: true }), true)).toBe("Se enviará cuando introduzcas el PIN.");
    // On its way: it is on the tablet, and nobody has to do anything.
    expect(chargedText(after("waiting"), true)).toBe("Venta guardada.");
    expect(chargedText(after("waiting", { syncing: true, nextRetryAt: NOW }), true)).toBe("Venta guardada.");
    for (const online of [true, false]) {
      for (const over of [{}, { offline: true }, { nextRetryAt: NOW }, { syncing: true, nextRetryAt: NOW }]) {
        const s = after("waiting", over);
        expect(chargedText(s, online) === later).toBe(queuePill(s, online).label.startsWith("Sin conexión"));
      }
    }
  });

  it("claims nothing of a sale that staff discarded", () => {
    expect(chargedText({ ...INITIAL_QUEUE_SNAPSHOT }, true)).toBe("");
  });
});

describe("queuePill", () => {
  const base: SaleQueueSnapshot = { ...INITIAL_QUEUE_SNAPSHOT, storage: "indexeddb" };

  it("says in plain Spanish whether sales are waiting, and how many", () => {
    expect(queuePill(base, true)).toMatchObject({ tone: "ok", label: "En línea y al día", count: null });
    expect(queuePill(base, false)).toMatchObject({ tone: "warn", label: "Sin conexión, nada pendiente", count: null });
    expect(queuePill({ ...base, pendingCount: 2 }, false)).toMatchObject({ tone: "warn", label: "Sin conexión: 2 ventas por enviar", count: 2 });
    expect(queuePill({ ...base, pendingCount: 2, offline: true }, true)).toMatchObject({ tone: "warn", label: "Sin conexión: 2 ventas por enviar" });
    expect(queuePill({ ...base, pendingCount: 1, syncing: true }, true)).toMatchObject({ label: "Enviando ventas", count: 1 });
    expect(queuePill({ ...base, failedCount: 1 }, true)).toMatchObject({ tone: "error", label: "1 venta sin enviar: revisar", action: "failed" });
  });

  it("does not blame the network while it waits to try a sale again (decision 63)", () => {
    expect(queuePill({ ...base, pendingCount: 1, nextRetryAt: 123 }, true).label).toBe("1 venta sin enviar: revisar");
  });
});
