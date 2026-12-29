/**
 * The service worker ("/sw.js", src/app/sw.js/route.ts). It has one job: when the network does not deliver a page, hand
 * out the copy that the page itself has put on the device (copy.ts). With a network every page comes from the server, so
 * no version of this file can keep an old app alive.
 *
 * It never answers for /api/*, for a POST, or for what an open page fetches; it reloads no page.
 *
 * Both workers are sent as the text of these functions: they may use nothing from outside themselves but their arguments.
 */

/** An emergency brake for a release: false makes every device delete its copies and its worker at its next load. */
export const WORKER_ALLOWED = true;

/** Every stored page is a cache of its own: "huerta-copy|/pos/1|<stamp>". */
export const COPY_PREFIX = "huerta-copy|";
/** Header of the stored page with its CopyMeta, URI-encoded. */
export const META_HEADER = "x-huerta-copy";
/** The network has this long to deliver a page of which there is a copy. */
export const PAGE_TIMEOUT_MS = 8_000;
/** The clock may be this much before the copy's own time; more, and it has been reset. */
export const CLOCK_SLACK_MS = 10 * 60_000;

/** What is known of a stored page. Times are the server's, in ms. */
export interface CopyMeta {
  address: string;
  kind: "till" | "purchase";
  /** "staff-1", "owner": copies of anybody else go when this one is stored. */
  who: string;
  /** "Caja Tienda 1" */
  label: string;
  /** When the server drew the page. */
  at: number;
  /** `at` in words, for the page without a network. */
  saved: string;
  /** The server's clock less the device's when it was stored. */
  skew: number;
  /** From then on it does not open. */
  until: number;
}

export interface WorkerConfig {
  prefix: string;
  header: string;
  timeoutMs: number;
  slackMs: number;
  /** The public demo: one line of English. */
  english: boolean;
}

interface FetchEventLike {
  request: Request;
  respondWith(answer: Promise<Response>): void;
  waitUntil(work: Promise<unknown>): void;
}

/** The part of ServiceWorkerGlobalScope used here (its library cannot be loaded beside the DOM's). */
export interface WorkerScope {
  location: { origin: string };
  caches: CacheStorage;
  registration: { unregister(): Promise<boolean> };
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  fetch(request: Request, init?: RequestInit): Promise<Response>;
  addEventListener(type: "install" | "activate", listener: (event: { waitUntil(work: Promise<unknown>): void }) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEventLike) => void): void;
}

/* The device's own clock is all a worker has. */
export function pageWorker(self: WorkerScope, config: WorkerConfig): void {
  type Found = { response: Response; meta: CopyMeta; name: string; state: "open" | "old" | "clock" };

  const names = async () => (await self.caches.keys()).filter((name) => name.startsWith(config.prefix));

  const forget = async () => {
    await Promise.all((await names()).map((name) => self.caches.delete(name)));
  };

  /** The complete copies, newest first: one that is still being made has no page yet. */
  const copies = async () => {
    const found: Found[] = [];
    for (const name of (await names()).sort().reverse()) {
      const address = name.split("|")[1];
      if (found.some((f) => f.meta.address === address)) continue;
      const response = await (await self.caches.open(name)).match(address);
      if (!response) continue;
      try {
        const meta = JSON.parse(decodeURIComponent(response.headers.get(config.header) ?? "")) as CopyMeta;
        const now = Date.now() + meta.skew;
        if (typeof meta.at !== "number" || typeof meta.until !== "number") continue;
        found.push({ response, meta, name, state: now < meta.at - config.slackMs ? "clock" : now >= meta.until ? "old" : "open" });
      } catch {
        // Not written by a version this worker knows: as if it were not there.
      }
    }
    return found;
  };

  const text = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  /** What stands in for the browser's own page: why, and what can be opened. */
  const noNetwork = (address: string, found: Found[]) => {
    const asked = found.find((f) => f.meta.address === address);
    const others = found.filter((f) => f.state === "open");
    const why =
      asked?.state === "clock"
        ? `La hora de este aparato está mal: dice ${new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid", dateStyle: "long", timeStyle: "short" })}. Ponla bien en los ajustes y toca «Reintentar».`
        : asked?.state === "old"
          ? asked.meta.kind === "till"
            ? `Los precios guardados son del ${asked.meta.saved}. Son demasiado viejos para vender con ellos.`
            : `La compra guardada es del ${asked.meta.saved} y ya no se abre.`
          : "Esta página necesita red.";
    const keys = others.map((f) => `<li><a href="${text(f.meta.address)}"><b>${text(f.meta.label)}</b><small>Datos del ${text(f.meta.saved)}</small></a></li>`).join("");
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin red · Huerta</title><style>
body{margin:0;padding:24px 16px;background:#f4f4f5;color:#18181b;font:16px/24px Archivo,system-ui,sans-serif}@media(min-width:1024px){body{padding:32px 24px}}
h1{margin:0;font-size:30px;line-height:36px}h2{margin:32px 0 12px;font-size:20px;line-height:28px}p{margin:12px 0 0;max-width:640px}ul{list-style:none;margin:0;padding:0;display:grid;gap:12px;max-width:640px}
a,button{box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;min-height:64px;padding:8px 20px;border:1px solid #d4d4d8;border-radius:10px;background:#fff;color:inherit;text-decoration:none;box-shadow:0 2px 0 #cfcfd4;font:600 18px/24px Archivo,system-ui,sans-serif}
button{margin-top:24px;border-color:#15803d;background:#15803d;color:#fff;box-shadow:0 3px 0 #14532d}small{font-size:14px;line-height:20px;font-weight:400;color:#52525b}</style></head><body><main><h1>Sin red</h1><p>${text(why)}</p>${
      config.english ? `<p lang="en"><small>No network. What this device has seen lately can still be opened.</small></p>` : ""
    }<button type="button" onclick="location.reload()">Reintentar</button>${keys === "" ? "" : `<h2>Se puede abrir sin red</h2><ul>${keys}</ul>`}</main></body></html>`;
    return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  };

  const page = async (request: Request, address: string) => {
    const found = await copies().catch((): Found[] => []);
    const copy = found.find((f) => f.meta.address === address && f.state === "open");
    if (!copy) return self.fetch(request).catch(() => noNetwork(address, found));
    // Whole or not at all: with a weak signal a page can also stop half-way.
    const patience = new AbortController();
    const timer = setTimeout(() => patience.abort(), config.timeoutMs);
    try {
      const answer = await self.fetch(request, { signal: patience.signal });
      if (answer.type === "opaqueredirect" || answer.body === null) return answer;
      const body = await answer.arrayBuffer();
      return new Response(body, { status: answer.status, statusText: answer.statusText, headers: answer.headers });
    } catch {
      return copy.response;
    } finally {
      clearTimeout(timer);
    }
  };

  self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));

  self.addEventListener("activate", (event) =>
    event.waitUntil(
      (async () => {
        await self.clients.claim();
        await Promise.all((await copies()).filter((f) => f.state === "old").map((f) => self.caches.delete(f.name)));
      })(),
    ),
  );

  self.addEventListener("fetch", (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    // "Salir": seen here too, in case the page's own code never ran. The request itself goes its way.
    if (request.method === "POST" && url.pathname === "/api/auth/logout") return event.waitUntil(forget());
    if (request.method !== "GET" || url.pathname.startsWith("/api/")) return;
    if (request.mode === "navigate") return event.respondWith(page(request, url.pathname + url.search));
    // Their names change with their content, so a stored one is never an old one.
    if (url.pathname.startsWith("/_next/static/")) {
      event.respondWith(
        self.caches
          .match(request.url, { ignoreVary: true })
          .catch(() => undefined)
          .then((stored) => stored ?? self.fetch(request)),
      );
    }
  });
}

/** With the switch off: takes the other one's place, deletes the copies and itself. Open pages are left alone. */
export function lastWorker(self: WorkerScope, config: WorkerConfig): void {
  self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
  self.addEventListener("activate", (event) =>
    event.waitUntil(
      (async () => {
        const names = await self.caches.keys();
        await Promise.all(names.filter((name) => name.startsWith(config.prefix)).map((name) => self.caches.delete(name)));
        await self.registration.unregister();
      })(),
    ),
  );
}

/** The text of /sw.js. */
export function workerScript(on: boolean, english: boolean): string {
  const config: WorkerConfig = { prefix: COPY_PREFIX, header: META_HEADER, timeoutMs: PAGE_TIMEOUT_MS, slackMs: CLOCK_SLACK_MS, english };
  return `(${(on && WORKER_ALLOWED ? pageWorker : lastWorker).toString()})(self,${JSON.stringify(config)});\n`;
}
