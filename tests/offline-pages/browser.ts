import { MemoryStorage } from "../support/memory-storage";

/** A browser's cache storage, its local storage and a server, as far as "Abrir sin red" uses them. */

const key = (request: string | Request) => new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
export const ORIGIN = "http://shop.test";

export class FakeCache {
  readonly items = new Map<string, { request: Request; response: Response }>();
  constructor(private readonly store: FakeCaches) {}
  async put(request: string | Request, response: Response): Promise<void> {
    if ((this.store.room -= 1) < 0) throw new DOMException("full", "QuotaExceededError");
    this.store.written.push(key(request).replace(ORIGIN, ""));
    this.items.set(key(request), { request: typeof request === "string" ? new Request(key(request)) : request, response });
  }
  async match(request: string | Request): Promise<Response | undefined> {
    if (this.store.hangs) return new Promise(() => undefined);
    if (this.store.slowMs > 0) await new Promise((resolve) => setTimeout(resolve, this.store.slowMs));
    return this.items.get(key(request))?.response.clone();
  }
  async keys(): Promise<Request[]> {
    if (this.store.hangs) return new Promise(() => undefined);
    if (this.store.slowMs > 0) await new Promise((resolve) => setTimeout(resolve, this.store.slowMs));
    return [...this.items.values()].map((i) => i.request);
  }
  async delete(request: string | Request): Promise<boolean> {
    this.store.room += 1;
    return this.items.delete(key(request));
  }
}

export class FakeCaches {
  readonly all = new Map<string, FakeCache>();
  /** How many more things fit. */
  room = Infinity;
  /** A disk that does not answer. */
  hangs = false;
  /** One that takes its time over every reading. */
  slowMs = 0;
  /** Every address put, in order. */
  written: string[] = [];
  async open(name: string): Promise<FakeCache> {
    if (!this.all.has(name)) this.all.set(name, new FakeCache(this));
    return this.all.get(name)!;
  }
  async keys(): Promise<string[]> {
    return [...this.all.keys()];
  }
  async delete(name: string): Promise<boolean> {
    return this.all.delete(name);
  }
  async match(request: string | Request): Promise<Response | undefined> {
    for (const cache of this.all.values()) {
      const found = await cache.match(request);
      if (found) return found;
    }
    return undefined;
  }
}

export type Server = (path: string, request: { method: string }) => Response | Promise<Response>;

export function fakeBrowser(server: Server) {
  const caches = new FakeCaches();
  // Object.keys() of a real Storage gives its keys.
  const memory = new MemoryStorage();
  const localStorage = new Proxy(memory, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function" ? (value as () => unknown).bind(target) : value;
    },
    ownKeys: (target) => Array.from({ length: target.length }, (_, i) => target.key(i)!),
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  });
  const registrations: { unregistered: boolean; unregister(): Promise<boolean> }[] = [];
  const serviceWorker = {
    register: async () => {
      const one = { unregistered: false, unregister: async () => (one.unregistered = true) };
      registrations.push(one);
    },
    getRegistrations: async () => registrations.filter((r) => !r.unregistered),
  };
  const fetch = async (input: string | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN);
    return server(url.pathname + url.search, { method: init?.method ?? "GET" });
  };
  return { caches, localStorage, navigator: { serviceWorker }, fetch, window: { localStorage, location: { origin: ORIGIN } } as { localStorage: Storage; location: { origin: string }; __huertaCopy?: unknown } };
}

/** The one answer that Response cannot make. */
export const redirected = (): Response => ({ type: "opaqueredirect", status: 0, body: null }) as unknown as Response;
