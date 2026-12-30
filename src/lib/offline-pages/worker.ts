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

/** What the names of our caches start with. */
export const COPY_PREFIX = "huerta-copy";
/** The stored pages, each under its address, and the files they need, each once. */
export const COPIES = "huerta-copy";
/** The products' pictures that a till has shown: the first to go when there is no room. */
export const PICTURES = "huerta-copy-pictures";
/** Header of a stored page's request and of its answer: its CopyMeta, URI-encoded. */
export const META_HEADER = "x-huerta-copy";
/** On every answer of a release that knows of copies (next.config.ts). */
export const RELEASE_HEADER = "x-huerta-copies";
/** On every answer of every release of this app, the first one included (next.config.ts), and of hardly anything else: the scale is read with it. */
export const APP_SIGN = { header: "permissions-policy", holds: "serial=(self)" } as const;
/** From the tap to the page, whatever is slow: the network has this long to deliver a page of which there is a copy. */
export const PAGE_TIMEOUT_MS = 8_000;
/** The device's storage has this long to answer before the network is asked. */
export const STORAGE_TIMEOUT_MS = 1_000;
/** A picture may take this long before a stored one takes its place. */
export const PICTURE_TIMEOUT_MS = 4_000;
/** The clock may be this much before the copy's own time; more, and it has been reset. */
export const CLOCK_SLACK_MS = 10 * 60_000;

/** What is known of a stored page. Times are the server's, in ms, but for `asked`. */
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
  /** When it was asked for, by the device's own clock. */
  asked: number;
  /** How many entries this device had delivered by then (delivered-kept.ts): those are in the page. */
  delivered: number;
  /** The files it needs. */
  files: string[];
}

export interface WorkerConfig {
  prefix: string;
  copies: string;
  pictures: string;
  header: string;
  releaseHeader: string;
  appSign: { header: string; holds: string };
  timeoutMs: number;
  storageMs: number;
  pictureMs: number;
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
  type Found = { meta: CopyMeta; request: Request; state: "open" | "old" | "clock" };

  /** `instead` when it takes too long: a slow disk must not stand between a page and the network. */
  const within = <T, E>(work: Promise<T>, ms: number, instead: E): Promise<T | E> => {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([work, new Promise<E>((resolve) => (timer = setTimeout(() => resolve(instead), ms)))]).finally(() => clearTimeout(timer));
  };

  const store = () => self.caches.open(config.copies);

  const forget = async () => {
    for (const name of (await self.caches.keys()).filter((n) => n.startsWith(config.prefix))) {
      // One by one first: a cache that is deleted while somebody holds it stays on the disk until he lets go.
      const cache = await self.caches.open(name);
      await Promise.all((await cache.keys()).map((request) => cache.delete(request)));
      await self.caches.delete(name);
    }
  };

  const copies = async (): Promise<Found[]> => {
    const cache = await store();
    const found: Found[] = [];
    for (const request of await cache.keys()) {
      if (new URL(request.url).pathname.startsWith("/_next/")) continue;
      try {
        const raw = request.headers.get(config.header) ?? (await cache.match(request))?.headers.get(config.header) ?? "";
        const meta = JSON.parse(decodeURIComponent(raw)) as CopyMeta;
        const now = Date.now() + meta.skew;
        if (typeof meta.at !== "number" || typeof meta.until !== "number") continue;
        found.push({ meta, request, state: now < meta.at - config.slackMs ? "clock" : now >= meta.until ? "old" : "open" });
      } catch {
        // Not written by a version this worker knows: as if it were not there.
      }
    }
    return found;
  };

  const isStaffTill = (meta: CopyMeta) => meta.kind === "till" && meta.who !== "owner";

  /**
   * What was the owner's goes the first time it is seen to have ended: a clock set back afterwards finds nothing. A till of
   * the staff stays, refused: it may be the clock that is wrong, and once that is right the shop has to sell.
   */
  const removeOld = async (found: readonly Found[]) => {
    const old = found.filter((f) => f.state === "old" && !isStaffTill(f.meta));
    if (old.length === 0) return;
    const cache = await store();
    await Promise.all(old.map((f) => cache.delete(f.request)));
  };

  const text = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  /** What stands in for the browser's own page: why, and what can be opened. */
  const noNetwork = (address: string, found: readonly Found[]) => {
    const others = found.filter((f) => f.state === "open");
    // On a tablet whose clock is wrong the till says so, and so does every other page while there is nothing to open.
    const asked = found.find((f) => f.meta.address === address) ?? (others.length === 0 ? found.find((f) => isStaffTill(f.meta)) : undefined);
    const here = new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid", dateStyle: "full", timeStyle: "short" });
    const why =
      asked?.state === "clock"
        ? `La hora de este aparato está mal: dice ${here}. Ponla bien en los ajustes y toca «Reintentar».`
        : asked?.state === "old"
          ? isStaffTill(asked.meta)
            ? `Este aparato dice que es ${here}. Si no es así, pon bien la fecha y la hora en los ajustes y toca «Reintentar». Si es así, los precios guardados son demasiado viejos para vender con ellos: son del ${asked.meta.saved}.`
            : `Lo guardado era del ${asked.meta.saved} y se ha borrado.`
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

  /**
   * This app, in a release that knows nothing of copies: somebody has gone back to an older one. The sign has to be there:
   * the page of a Wi-Fi that wants a log-in, or of a host in trouble, says nothing about our release.
   */
  const isOlderRelease = (answer: Response) => answer.status === 200 && (answer.headers.get(config.appSign.header) ?? "").includes(config.appSign.holds) && answer.headers.get(config.releaseHeader) === null;

  /**
   * An older release cannot make a copy anew, nor add to it what is noted from now on: one that stayed would show the day
   * without it, and somebody would note it again.
   */
  const leave = async () => {
    await forget();
    await self.registration.unregister();
  };

  /** `fromNetwork` hears of every answer that came from the server. */
  const page = async (request: Request, address: string, reading: Promise<Found[]>, fromNetwork: (answer: Response) => void) => {
    const ask = async (init?: RequestInit) => {
      const answer = await self.fetch(request, init);
      if (answer.type !== "opaqueredirect") fromNetwork(answer);
      return answer;
    };
    let timer: ReturnType<typeof setTimeout>;
    const over = new Promise<"over">((resolve) => (timer = setTimeout(() => resolve("over"), config.timeoutMs)));
    const none: Found[] = [];
    let found: readonly Found[] | null = null;
    /** The copy itself, read while the network is asked, so that nothing is left to wait for once its time is over. */
    const copy = reading.then(async (all) => {
      found = all;
      const one = all.find((f) => f.meta.address === address && f.state === "open");
      return one ? ((await (await store()).match(one.request, { ignoreVary: true })) ?? null) : null;
    }).catch(() => null);
    const there = () => found?.some((f) => f.meta.address === address && f.state === "open") ?? null;
    try {
      await within(reading, config.storageMs, null);
      // As without a worker: the browser waits for as long as it likes.
      if (there() === false) return await ask().catch(() => noNetwork(address, found ?? none));

      const patience = new AbortController();
      // Whole or not at all: with a weak signal a page can also stop half-way.
      const whole = ask({ signal: patience.signal })
        .then(async (answer) => {
          if (answer.type === "opaqueredirect" || answer.body === null) return answer;
          const body = await answer.arrayBuffer();
          return new Response(body, { status: answer.status, statusText: answer.statusText, headers: answer.headers });
        })
        .catch(() => null);
      const first = await Promise.race([whole, over]);
      if (first !== null && first !== "over") return first;
      // The storage has answered late that there is no copy: then the network is all there is.
      if (first === "over" && there() === false) return (await whole) ?? noNetwork(address, found ?? none);
      const kept = await Promise.race([copy, over]);
      patience.abort();
      return kept !== null && kept !== "over" ? kept : noNetwork(address, found ?? none);
    } finally {
      clearTimeout(timer!);
    }
  };

  const stored = (name: string, request: Request) => self.caches.open(name).then((cache) => cache.match(request.url, { ignoreVary: true })).catch(() => undefined);

  /** Their names change with their content, so a stored one is never an old one. */
  const file = async (request: Request) => {
    const reading = stored(config.copies, request);
    const soon = await within(reading, config.storageMs, undefined);
    if (soon) return soon;
    // Whichever comes first: behind a slow disk the network may be the one that never answers.
    return new Promise<Response>((resolve, reject) => {
      const asked = self.fetch(request);
      void reading.then((late) => late && resolve(late));
      asked.then(resolve, (err: unknown) => void reading.then((late) => (late ? resolve(late) : reject(err as Error))));
    });
  };

  /** A picture is the network's while it answers. */
  const picture = async (request: Request) => {
    const asked = self.fetch(request);
    const soon = await within(asked.catch(() => null), config.pictureMs, null);
    return soon ?? (await within(stored(config.pictures, request), config.timeoutMs, undefined)) ?? asked;
  };

  self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));

  self.addEventListener("activate", (event) => event.waitUntil(Promise.all([self.clients.claim(), copies().then(removeOld)])));

  self.addEventListener("fetch", (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    // "Salir": seen here too, in case the page's own code never ran. The request itself goes its way.
    if (request.method === "POST" && url.pathname === "/api/auth/logout") return event.waitUntil(forget());
    if (request.method !== "GET" || url.pathname.startsWith("/api/")) return;
    if (request.mode === "navigate") {
      const reading = copies().catch((): Found[] => []);
      let older = false;
      const answer = page(request, url.pathname + url.search, reading, (from) => (older = isOlderRelease(from)));
      event.respondWith(answer);
      return event.waitUntil(Promise.all([reading.then(removeOld), answer.then(() => (older ? leave() : undefined))]).catch(() => undefined));
    }
    if (url.pathname.startsWith("/_next/static/")) return event.respondWith(file(request));
    if (request.destination === "image") event.respondWith(picture(request));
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
  const config: WorkerConfig = {
    prefix: COPY_PREFIX,
    copies: COPIES,
    pictures: PICTURES,
    header: META_HEADER,
    releaseHeader: RELEASE_HEADER,
    appSign: APP_SIGN,
    timeoutMs: PAGE_TIMEOUT_MS,
    storageMs: STORAGE_TIMEOUT_MS,
    pictureMs: PICTURE_TIMEOUT_MS,
    slackMs: CLOCK_SLACK_MS,
    english,
  };
  return `(${(on && WORKER_ALLOWED ? pageWorker : lastWorker).toString()})(self,${JSON.stringify(config)});\n`;
}
