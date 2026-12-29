import { MemoryStorage } from "../support/memory-storage";

/** A browser's cache storage, its local storage and a server, as far as "Abrir sin red" uses them. */

const key = (request: string | Request) => new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
export const ORIGIN = "http://shop.test";

export class FakeCache {
  readonly items = new Map<string, Response>();
  constructor(private readonly room: () => boolean) {}
  async put(request: string | Request, response: Response): Promise<void> {
    if (!this.room()) throw new DOMException("full", "QuotaExceededError");
    this.items.set(key(request), response);
  }
  async match(request: string | Request): Promise<Response | undefined> {
    return this.items.get(key(request))?.clone();
  }
}

export class FakeCaches {
  readonly all = new Map<string, FakeCache>();
  /** How many more things fit. */
  room = Infinity;
  async open(name: string): Promise<FakeCache> {
    if (!this.all.has(name)) this.all.set(name, new FakeCache(() => (this.room -= 1) >= 0));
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
  return { caches, localStorage, navigator: { serviceWorker }, fetch, window: { localStorage } as { localStorage: Storage; __huertaCopy?: unknown } };
}

/** The one answer that Response cannot make. */
export const redirected = (): Response => ({ type: "opaqueredirect", status: 0, body: null }) as unknown as Response;
