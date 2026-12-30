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
/** After that, how long the server may still say which release it is. */
export const LATE_ANSWER_MS = 30_000;
/** The device's storage has this long to answer before the network is asked. */
export const STORAGE_TIMEOUT_MS = 1_000;
/** A picture may take this long before a stored one takes its place. */
export const PICTURE_TIMEOUT_MS = 4_000;
/** The clock may be this much before the copy's own time; more, and it has been reset. */
export const CLOCK_SLACK_MS = 10 * 60_000;

/** From here on a clock counts as wrong (closing/clock.ts, CLOCK_WARNING_MS). */
export const CLOCK_WRONG_MS = 5 * 60_000;
/** In a till's address, for one opening without a network: what the person said the time is. */
export const CLOCK_ANSWER = "reloj";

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
  /** Only in an opened page: the clock has been put right since, by so much; `skew` is then 0 and `asked` of the clock of now. */
  moved?: { by: number; from: number };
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
  lateMs: number;
  slackMs: number;
  wrongMs: number;
  answer: string;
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
  type State = "open" | "old" | "clock";
  /** `stored`: with the clock as wrong as it was when the copy was stored; `corrected`: with the clock as it reads. "ask": both can be. */
  type Found = { meta: CopyMeta; request: Request; state: State | "ask"; stored: State; corrected: boolean };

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

  const isStaffTill = (meta: CopyMeta) => meta.kind === "till" && meta.who !== "owner";

  const copies = async (): Promise<Found[]> => {
    const cache = await store();
    const found: Found[] = [];
    for (const request of await cache.keys()) {
      if (new URL(request.url).pathname.startsWith("/_next/")) continue;
      try {
        const raw = request.headers.get(config.header) ?? (await cache.match(request))?.headers.get(config.header) ?? "";
        const meta = JSON.parse(decodeURIComponent(raw)) as CopyMeta;
        if (typeof meta.at !== "number" || typeof meta.until !== "number") continue;
        const at = (now: number): State => (now < meta.at - config.slackMs ? "clock" : now >= meta.until ? "old" : "open");
        const [stored, asRead] = [at(Date.now() + meta.skew), at(Date.now())];
        // A till says itself that the clock is wrong and has to be put right: so it may have been, without a network to hear
        // of it. The owner's copies are not given that second chance: they end with his session, whatever the clock says.
        if (Math.abs(meta.skew) <= config.wrongMs || !isStaffTill(meta)) found.push({ meta, request, state: stored, stored, corrected: false });
        // The clock reads less than when the copy was stored: it has been set back since, and what was known of it is void.
        else if (stored === "clock") found.push({ meta, request, state: asRead, stored, corrected: true });
        // Put right, or as wrong as before and later than it says: only a person can tell.
        else if (asRead === "open") found.push({ meta, request, state: "ask", stored, corrected: false });
        else found.push({ meta, request, state: stored === "open" ? "open" : asRead, stored, corrected: false });
      } catch {
        // Not written by a version this worker knows: as if it were not there.
      }
    }
    return found;
  };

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

  const inWords = (at: number) => new Date(at).toLocaleString("es-ES", { timeZone: "Europe/Madrid", dateStyle: "full", timeStyle: "short" });

  /** What stands in for the browser's own page: why, and what can be opened. */
  const noNetwork = (address: string, found: readonly Found[], answer: string | null = null) => {
    const others = found.filter((f) => (f.state === "open" || f.state === "ask") && f.meta.address !== address);
    // On a tablet whose clock is wrong the till says so, and so does every other page while there is nothing to open.
    const asked = found.find((f) => f.meta.address === address) ?? (others.length === 0 ? found.find((f) => isStaffTill(f.meta)) : undefined);
    const here = inWords(Date.now());
    const asks = asked?.state === "ask" && asked.meta.address === address && answer !== "vieja" ? asked : null;
    const why = asks
      ? "Cuando se guardó esta caja, la hora de este aparato estaba mal. Toca la que es de verdad:"
      : asked?.state === "clock" && !isStaffTill(asked.meta) && Date.now() >= asked.meta.at - config.slackMs
        ? "La hora de este aparato ha cambiado desde que se guardó esta página. Ahora necesita red."
        : asked?.state === "ask"
          ? `Los precios guardados son demasiado viejos para vender con ellos: son del ${asked.meta.saved}. Pon bien la fecha y la hora de este aparato en los ajustes. La caja se abrirá cuando haya red.`
          : asked?.state === "clock"
            ? `La hora de este aparato está mal: dice ${here}. Ponla bien en los ajustes y toca «Reintentar».`
            : asked?.state === "old"
              ? isStaffTill(asked.meta)
                ? `Este aparato dice que es ${here}. Si no es así, pon bien la fecha y la hora en los ajustes y toca «Reintentar». Si es así, los precios guardados son demasiado viejos para vender con ellos: son del ${asked.meta.saved}.`
                : `Lo guardado era del ${asked.meta.saved} y se ha borrado.`
              : "Esta página necesita red.";
    const key = (say: string, time: number, note: string) => `<li><a href="${text(`${address}?${config.answer}=${say}`)}"><b>${text(inWords(time))}</b><small>${text(note)}</small></a></li>`;
    const times = asks
      ? `<ul style="margin-top:16px">${key("bien", Date.now(), "Es la que dice este aparato.")}${key(asks.stored === "open" ? "mal" : "vieja", Date.now() + asks.meta.skew, "Este aparato sigue con la hora mal.")}</ul><p>Si no es ninguna de las dos, pon bien la fecha y la hora en los ajustes y toca «Reintentar».</p>`
      : "";
    const keys = others.map((f) => `<li><a href="${text(f.meta.address)}"><b>${text(f.meta.label)}</b><small>Datos del ${text(f.meta.saved)}</small></a></li>`).join("");
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin red · Huerta</title><style>
body{margin:0;padding:24px 16px;background:#f4f4f5;color:#18181b;font:16px/24px Archivo,system-ui,sans-serif}@media(min-width:1024px){body{padding:32px 24px}}
h1{margin:0;font-size:30px;line-height:36px}h2{margin:32px 0 12px;font-size:20px;line-height:28px}p{margin:12px 0 0;max-width:640px}ul{list-style:none;margin:0;padding:0;display:grid;gap:12px;max-width:640px}
a,button{box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;min-height:64px;padding:8px 20px;border:1px solid #d4d4d8;border-radius:10px;background:#fff;color:inherit;text-decoration:none;box-shadow:0 2px 0 #cfcfd4;font:600 18px/24px Archivo,system-ui,sans-serif}
button{margin-top:24px;border-color:#15803d;background:#15803d;color:#fff;box-shadow:0 3px 0 #14532d}small{font-size:14px;line-height:20px;font-weight:400;color:#52525b}</style></head><body><main><h1>${asks ? "¿Qué hora es?" : "Sin red"}</h1><p>${text(why)}</p>${times}${
      config.english ? `<p lang="en"><small>${asks ? "No network, and this device's clock was wrong when the till was stored. Tap the time it really is." : "No network. What this device has seen lately can still be opened."}</small></p>` : ""
    }<button type="button" onclick="location.replace(${text(JSON.stringify(address))})">Reintentar</button>${keys === "" ? "" : `<h2>Se puede abrir sin red</h2><ul>${keys}</ul>`}</main></body></html>`;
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

  /**
   * The stored page as it is to be opened. `right`: the clock has been put right since: what was known of it is dropped, and
   * the page is told how far it was moved, for what waits on the tablet from before (offline/clock-moved.ts).
   */
  const opened = async (kept: Response, meta: CopyMeta, right: boolean) => {
    const html = (await kept.text()).replace(/window\.__huertaCopy=(\{.*?\});document\./, (all, json: string) => {
      const now = JSON.parse(json) as CopyMeta;
      const said = right ? { ...now, skew: 0, asked: meta.at, moved: { by: meta.skew, from: meta.asked } } : now;
      return `history.replaceState(null,"",${JSON.stringify(meta.address)});window.__huertaCopy=${JSON.stringify(said).replaceAll("<", "\\u003c")};document.`;
    });
    return new Response(html, { headers: kept.headers });
  };

  /** `headers`: whether what the server answers, however late, is an older release's. */
  const page = async (request: Request, address: string, answer: string | null, reading: Promise<Found[]>, headers: Promise<boolean>[]) => {
    const ask = (init?: RequestInit) => {
      const come = self.fetch(request, init);
      headers.push(come.then(isOlderRelease, () => false));
      return come;
    };
    let timer: ReturnType<typeof setTimeout>;
    const over = new Promise<"over">((resolve) => (timer = setTimeout(() => resolve("over"), config.timeoutMs)));
    const none: Found[] = [];
    let found: readonly Found[] | null = null;
    /** The copy itself, read while the network is asked, so that nothing is left to wait for once its time is over. */
    const copy = reading.then(async (all) => {
      found = all;
      const one = all.find((f) => f.meta.address === address);
      const right = one?.state === "open" ? one.corrected : one?.state === "ask" && answer === "bien";
      if (!one || !(one.state === "open" || right || (one.state === "ask" && one.stored === "open" && answer === "mal"))) return null;
      const kept = await (await store()).match(one.request, { ignoreVary: true });
      if (!kept) return null;
      return right || answer !== null ? opened(kept, one.meta, right) : kept;
    }).catch(() => null);
    const there = () => found?.some((f) => f.meta.address === address && (f.state === "open" || f.state === "ask")) ?? null;
    try {
      await within(reading, config.storageMs, null);
      // As without a worker: the browser waits for as long as it likes.
      if (there() === false) return await ask().catch(() => noNetwork(address, found ?? none, answer));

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
      if (first === "over" && there() === false) return (await whole) ?? noNetwork(address, found ?? none, answer);
      const kept = await Promise.race([copy, over]);
      // The page is not waited for any more, only whose it is, for a while.
      const late = setTimeout(() => patience.abort(), config.lateMs);
      void headers[0].then(() => {
        clearTimeout(late);
        patience.abort();
      });
      return kept !== null && kept !== "over" ? kept : noNetwork(address, found ?? none, answer);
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
      const said = url.searchParams.get(config.answer);
      if (said !== null) url.searchParams.delete(config.answer);
      const headers: Promise<boolean>[] = [];
      const answer = page(request, url.pathname + url.search, said, reading, headers);
      event.respondWith(answer);
      // Also an answer that came too late for this page: the copy is open by then, and the next page is the older release's.
      const older = answer.then(async () => ((await Promise.all(headers)).includes(true) ? leave() : undefined));
      return event.waitUntil(Promise.all([reading.then(removeOld), older]).catch(() => undefined));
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
    lateMs: LATE_ANSWER_MS,
    slackMs: CLOCK_SLACK_MS,
    wrongMs: CLOCK_WRONG_MS,
    answer: CLOCK_ANSWER,
    english,
  };
  return `(${(on && WORKER_ALLOWED ? pageWorker : lastWorker).toString()})(self,${JSON.stringify(config)});\n`;
}
