import type { TillEvent, TillEventRequest } from "@/lib/closing/events";
import type { RecordSaleRequest } from "@/lib/contracts";
import { EntryOutbox, EVENTS_ENDPOINT, type NewEntry } from "@/lib/offline/outbox";
import { MemoryOutboxStore, type OutboxStore } from "@/lib/offline/outbox-store";
import { SaleQueue, SALES_ENDPOINT } from "@/lib/offline/sale-queue";
import { MemorySaleStore, type QueuedSale, type SaleStore } from "@/lib/offline/sale-store";
import { TillClock } from "@/lib/offline/till-clock";

/**
 * A tablet, its browser tabs and the server, without a browser and on a clock the test moves (fake timers).
 * The storages, the locks and the channel are shared by the tabs, as in a browser. A tab that is killed stops
 * at whatever it was waiting for: its requests may still arrive.
 */

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const never = <T>() => new Promise<T>(() => undefined);

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
export const refusal = (status: number, code: string, details?: unknown): Response => json(status, { error: { code, message: `No: ${code}`, ...(details === undefined ? {} : { details }) } });

export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}
export const PRODUCT = uuid(999_999);

export function waste(grams = 350, more: Partial<NewEntry<"waste">> = {}): NewEntry<"waste"> {
  return { kind: "waste", payload: { product_id: PRODUCT, grams, entry: "typed" }, label: { title: "Merma", detail: `Tomate, ${grams} g` }, ...more };
}
export const paidOut = (amount: number, id: string): NewEntry<"cash_movement"> => ({ kind: "cash_movement", id, payload: { direction: "out", reason: "supplier", amount }, label: { title: "Dinero", detail: "proveedor" } });
export const takeBack = (cancels: string, id: string): NewEntry<"cash_movement"> => ({ kind: "cash_movement", id, payload: { cancels }, label: { title: "Dinero", detail: "anular" } });
export const scaleTotal = (total: number, id: string, more: object = {}): NewEntry<"scale_sales"> => ({
  kind: "scale_sales",
  id,
  payload: { day_from: "2026-12-28", scales: [{ scale_no: 1, printed_total: total, was_reset: true }], ...more },
  label: { title: "Ventas de la balanza", detail: `${total} €` },
});
export const saleOf = (n: number, soldAt = new Date(Date.now()).toISOString()): RecordSaleRequest => ({
  sale_id: uuid(n),
  shop_id: 1,
  payment_method: "cash",
  items: [{ product_id: PRODUCT, grams_sold: 1000, price_per_kg: 2 }],
  sold_at: soldAt,
});

const contentOf = ({ kind, shop_id, day, payload }: TillEvent) => JSON.stringify([kind, shop_id, day, payload]);

/** What becomes of one request on its way. */
export type Fate = "ok" | "lost" | "answer-lost" | "late" | "fault" | "nonsense";

/** submit_till_event() and record_sale(), as far as the tablet can tell. */
export class FakeServer {
  /** Every entry it has, with what it said. */
  readonly events = new Map<string, { content: string; event: TillEventRequest }>();
  readonly sales = new Set<string>();
  /** In order: what was tried to be sent, whether or not it arrived. */
  readonly sent: string[] = [];
  readonly bodies: TillEventRequest[] = [];
  /** How often each was stored: never more than once. */
  readonly applied: string[] = [];
  session = true;
  online = true;
  /** Always a 500 for these ids. */
  readonly broken = new Set<string>();
  /** Its answer to an entry it would else store; null = stores it. */
  judge: (event: TillEventRequest) => Response | null = () => null;
  fate: (id: string) => Fate = () => "ok";
  latency: () => number = () => 0;

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as TillEventRequest & RecordSaleRequest;
    const id = url === EVENTS_ENDPOINT ? body.event_id : body.sale_id;
    this.sent.push(id);
    if (url === EVENTS_ENDPOINT) this.bodies.push(body);
    const fate = this.online ? this.fate(id) : "lost";
    const ms = this.latency();
    if (ms > 0) await wait(ms);
    const handle = () => (url === EVENTS_ENDPOINT ? this.takeEvent(body) : url === SALES_ENDPOINT ? this.takeSale(body) : refusal(404, "NOT_FOUND"));
    switch (fate) {
      case "ok":
        return handle();
      case "answer-lost":
        handle();
        throw new TypeError("Failed to fetch");
      case "late":
        setTimeout(handle, 1 + this.latency() * 20);
        throw new TypeError("Failed to fetch");
      case "lost":
        throw new TypeError("Failed to fetch");
      case "fault":
        return refusal(503, "UNAVAILABLE");
      case "nonsense":
        return new Response("<!doctype html>", { status: 200 });
    }
  };

  private takeSale(sale: RecordSaleRequest): Response {
    if (!this.session) return refusal(401, "UNAUTHENTICATED");
    if (this.broken.has(sale.sale_id)) return refusal(500, "INTERNAL");
    const duplicate = this.sales.has(sale.sale_id);
    this.sales.add(sale.sale_id);
    if (!duplicate) this.applied.push(sale.sale_id);
    return json(200, { sale_id: sale.sale_id, total_amount: 2, duplicate });
  }

  private takeEvent(event: TillEventRequest): Response {
    if (!this.session) return refusal(401, "UNAUTHENTICATED");
    if (this.broken.has(event.event_id)) return refusal(500, "INTERNAL");
    const before = this.events.get(event.event_id);
    if (before) return before.content === contentOf(event) ? json(200, { event_id: event.event_id, duplicate: true, result: { n: 1 } }) : refusal(409, "EVENT_ID_CONFLICT");
    const no = this.judge(event);
    if (no) return no;
    if (event.kind === "cash_movement" && "cancels" in event.payload && !this.events.has(event.payload.cancels)) return refusal(422, "UNKNOWN_MOVEMENT");
    this.events.set(event.event_id, { content: contentOf(event), event });
    this.applied.push(event.event_id);
    return json(200, { event_id: event.event_id, duplicate: false, result: { n: 1 } });
  }
}

/** navigator.locks for several tabs. A killed tab lets go of what it had. */
class FakeLocks {
  private readonly queues = new Map<string, { tab: Tab; start: () => void }[]>();

  of(tab: Tab): Pick<LockManager, "request"> {
    const request = async (name: string, work: () => Promise<unknown>) => {
      const queue = this.queues.get(name) ?? [];
      this.queues.set(name, queue);
      await new Promise<void>((resolve) => {
        queue.push({ tab, start: resolve });
        if (queue.length === 1) resolve();
      });
      try {
        return await work();
      } finally {
        if (!tab.dead) this.next(queue);
      }
    };
    return { request } as unknown as Pick<LockManager, "request">;
  }

  release(tab: Tab): void {
    for (const queue of this.queues.values()) {
      for (let i = queue.length - 1; i > 0; i--) if (queue[i].tab === tab) queue.splice(i, 1);
      if (queue[0]?.tab === tab) this.next(queue);
    }
  }

  private next(queue: { start: () => void }[]): void {
    queue.shift();
    queue[0]?.start();
  }
}

export class Tablet {
  readonly entries = new MemoryOutboxStore();
  readonly sales = new MemorySaleStore();
  readonly locks = new FakeLocks();
  readonly tabs: Tab[] = [];
  /** The tablet's clock less the real one. */
  skew = 0;
  /** sales.device_id; undefined = a browser that keeps nothing. */
  device: string | undefined;
  /** A sale the server has just taken. */
  onSent: ((sale: QueuedSale) => void) | undefined;
  /** true = this write or read fails, as on a full disk. */
  storageFails: () => boolean = () => false;
  storageDelay: () => number = () => 0;

  constructor(readonly server: { fetch(url: string, init: RequestInit): Promise<Response> }) {}

  readonly now = () => Date.now() + this.skew;

  open(): Tab {
    const tab = new Tab(this);
    this.tabs.push(tab);
    return tab;
  }
}

export class Tab {
  dead = false;
  readonly queue: SaleQueue;
  readonly core: EntryOutbox;
  readonly clock: TillClock;
  private readonly channels: { onmessage: ((event: MessageEvent) => void) | null; name: string }[] = [];

  constructor(readonly tablet: Tablet) {
    this.clock = new TillClock(tablet.now);
    const fetchImpl = async (url: string, init: RequestInit) => {
      try {
        const answer = await tablet.server.fetch(url, init);
        return this.dead ? await never<Response>() : answer;
      } catch (err) {
        if (this.dead) return never<Response>();
        throw err;
      }
    };
    this.queue = new SaleQueue({ store: this.living<SaleStore>(tablet.sales, () => false), fetchImpl, now: tablet.now, autoRetry: true, locks: tablet.locks.of(this), broadcast: this.channel("sales"), onSent: (sale) => tablet.onSent?.(sale) });
    this.core = new EntryOutbox({
      store: this.living<OutboxStore>(tablet.entries, () => tablet.storageFails()),
      sales: this.queue,
      fetchImpl,
      clock: this.clock,
      locks: tablet.locks.of(this),
      channel: this.channel("outbox"),
      now: tablet.now,
      deviceId: () => tablet.device,
    });
  }

  get outbox() {
    return this.core.forShop(1);
  }

  /** The page is gone, at whatever point it was. */
  kill(): void {
    this.dead = true;
    this.queue.dispose();
    this.core.dispose();
    this.tablet.locks.release(this);
    this.tablet.tabs.splice(this.tablet.tabs.indexOf(this), 1);
  }

  /** One after the other, as the transactions of one connection; and nothing more once the page is gone. */
  private living<S extends object>(store: S, fails: () => boolean): S {
    let last: Promise<unknown> = Promise.resolve();
    return new Proxy(store, {
      get: (target, name) => {
        const member = Reflect.get(target, name) as unknown;
        if (typeof member !== "function") return member;
        return (...args: unknown[]) => {
          const work = async () => {
            const delay = this.tablet.storageDelay();
            if (delay > 0) await wait(delay);
            if (this.dead) return never();
            if (fails()) throw new DOMException("full", "QuotaExceededError");
            const answer: unknown = await (member as (...a: unknown[]) => unknown).apply(target, args);
            if (delay > 0) await wait(delay);
            return this.dead ? never() : answer;
          };
          const mine = last.then(work);
          last = mine.catch(() => undefined);
          return mine;
        };
      },
    });
  }

  private channel(name: string) {
    const channel = {
      name,
      onmessage: null as ((event: MessageEvent) => void) | null,
      postMessage: (message: unknown) => {
        const data: unknown = structuredClone(message);
        for (const tab of this.tablet.tabs) {
          if (tab === this) continue;
          for (const other of tab.channels) if (other.name === name) setTimeout(() => !tab.dead && other.onmessage?.({ data } as MessageEvent), 1);
        }
      },
      close: () => undefined,
    };
    this.channels.push(channel);
    return channel;
  }
}
