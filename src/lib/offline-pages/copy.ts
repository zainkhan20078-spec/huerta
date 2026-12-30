import { isShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import type { ClockChange } from "@/lib/offline/clock-moved";
import { deliveredSoFar, dropDelivered, KEPT_EVENTS_KEY } from "./delivered-kept";
import { SHOP_TABLET_KEY, SHOP_TABLET_MS, endOf, markOf, type CopyMark } from "./mark";
import { COPIES, COPY_PREFIX, META_HEADER, PICTURES, type CopyMeta } from "./worker";
import { savedText } from "./words";

/**
 * "Abrir sin red", the page's side (specs/OFFLINE.md): an open page asks the server for itself once more and puts the
 * answer on the device, whole, with every file it needs. worker.ts hands it out when there is no network.
 *
 * All pages are in one cache, with each file once: a page made again replaces only itself. Chromium gives the space of a
 * deleted cache back only once nobody holds it any more, and until then a full device would refuse a sale; what is
 * deleted entry by entry is gone at once.
 */

export const WORKER_URL = "/sw.js";
const LOCK = "huerta-copy";
const REQUEST_TIMEOUT_MS = 20_000;
/** Days of "Compra" kept at once. */
const KEPT_PURCHASES = 3;
/** Changes whenever the copies are deleted: one that was being made meanwhile is then dropped. */
const EPOCH_KEY = "huerta.copies";
/** The last answers of the server to "Tu pedido", by day (order-kept.ts): they go with the copies. */
export const KEPT_ORDER_PREFIX = "huerta.copy-order.";

/** The pictures of all tills together. In the demo one is 38 KB on average: about 130 products. */
export const PICTURES_LIMIT = 5_000_000;
const SIZE_HEADER = "x-huerta-size";
/** After the device was full: long enough for somebody to have done something about it. */
const NO_ROOM_MS = 30 * 60_000;

let keeping = true;
/** "Abrir sin red" on this page: while it is off nothing is written for a copy. */
export const keepsCopies = (): boolean => keeping;
export function setKeeping(on: boolean): void {
  keeping = on && supported();
}

const supported = (): boolean => typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof caches !== "undefined";

// ---------------------------------------------------------------------------
// The copy this page was opened from
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    /** Written into the stored page only. */
    __huertaCopy?: CopyMeta;
  }
}

/**
 * The copy that data drawn at `drawn` (the server's time) came with; null where it came from the server just now, also
 * when this tab was opened from a copy and has been to other pages since.
 */
export function copyOf(drawn: string | undefined): CopyMeta | null {
  const copy = typeof window === "undefined" ? undefined : window.__huertaCopy;
  return copy === undefined || (drawn !== undefined && Date.parse(drawn) > copy.at) ? null : copy;
}

/** The page was opened from a copy after somebody had put the tablet's clock right (worker.ts). */
export const clockChangeOfCopy = (): ClockChange | null => (typeof window === "undefined" ? null : (window.__huertaCopy?.moved ?? null));

/** Our server's time, in ms, as the copy lets this device know it. */
export const serverNow = (copy: CopyMeta): number => Date.now() + copy.skew;

/**
 * The server's time when a page is drawn, for a clock that compares it with the device's now. A copy was drawn long ago:
 * there it is what the device's clock says, put right by what was known then.
 */
export function timeOfDrawing(serverTime: string | undefined): string | undefined {
  const copy = copyOf(serverTime);
  return copy === null || serverTime === undefined ? serverTime : new Date(serverNow(copy)).toISOString();
}

// ---------------------------------------------------------------------------
// What changed since the copy was made
// ---------------------------------------------------------------------------

const outdated = new Set<() => void>();

/** Something the page shows was saved on the server: the copy is to be made again. */
export function copyOutdated(): void {
  for (const listener of outdated) listener();
}

export function onOutdated(listener: () => void): () => void {
  outdated.add(listener);
  return () => {
    outdated.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Making one
// ---------------------------------------------------------------------------

const FILE = /\/_next\/static\/[^"'\\\s<>()]+/g;

/** The files a page names, as it names them (also in the data React reads). */
export const filesOf = (html: string): string[] => [...new Set(html.match(FILE) ?? [])].map((file) => file.replaceAll("&amp;", "&"));

/** What a style sheet loads: fonts. */
export function filesOfStyle(css: string, address: string): string[] {
  return [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => new URL(m[1], new URL(address, "http://x"))).flatMap((url) => (url.pathname.startsWith("/_next/static/") ? [url.pathname + url.search] : []));
}

/** The stored page says that it is one, before any of its own code runs; the tag leaves no trace for React to trip over. */
export function withMeta(html: string, meta: CopyMeta): string {
  const json = JSON.stringify({ ...meta, files: [] }).replaceAll("<", "\\u003c");
  return html.replace(/<head[^>]*>/, (head) => `${head}<script>window.__huertaCopy=${json};document.currentScript.remove()</script>`);
}

const pathOf = (url: string): string => new URL(url).pathname + new URL(url).search;
const isFull = (err: unknown): boolean => err instanceof DOMException && err.name === "QuotaExceededError";

/** Entry by entry, and only then the cache itself (see above). true: there was something. */
async function empty(name: string): Promise<boolean> {
  if (!(await caches.keys()).includes(name)) return false;
  const cache = await caches.open(name);
  const all = await cache.keys();
  await Promise.all(all.map((request) => cache.delete(request)));
  await caches.delete(name);
  return all.length > 0;
}

async function deleteCopies(): Promise<boolean> {
  const names = (await caches.keys()).filter((name) => name.startsWith(COPY_PREFIX));
  return (await Promise.all(names.map(empty))).some(Boolean);
}

/** When the device was full: for everything, and for the pictures alone. */
let fullAt = Number.NaN;
let picturesFullAt = Number.NaN;
/** A clock set back since ends it. */
const justFull = (at: number): boolean => Date.now() >= at && Date.now() - at < NO_ROOM_MS;

/**
 * A sale or an entry finds no room on the device: everything of ours goes, at once, and stays away for a while. false:
 * there was nothing to give.
 */
export async function makeRoom(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  fullAt = Date.now();
  newEpoch();
  try {
    return await deleteCopies();
  } catch (err) {
    log.warn("offline_pages.no_room_made", {}, err);
    return false;
  }
}

/** What is being stored at this moment is dropped. */
function newEpoch(): void {
  try {
    window.localStorage.setItem(EPOCH_KEY, `${Date.now()}-${Math.random()}`);
  } catch (err) {
    log.warn("offline_pages.epoch_not_set", {}, err);
  }
}

function epoch(): string | null {
  try {
    return window.localStorage.getItem(EPOCH_KEY);
  } catch {
    return null;
  }
}

function isShopTablet(now: number): boolean {
  try {
    return now - Number(window.localStorage.getItem(SHOP_TABLET_KEY) ?? 0) < SHOP_TABLET_MS;
  } catch {
    return true; // Not known: the careful answer.
  }
}

/** A till of the staff was opened in this browser. */
export function noteShopTablet(): void {
  try {
    window.localStorage.setItem(SHOP_TABLET_KEY, String(Date.now()));
  } catch (err) {
    log.warn("offline_pages.tablet_not_noted", {}, err);
  }
}

async function load(file: string): Promise<Response> {
  const answer = await fetch(file, { credentials: "same-origin", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (answer.status !== 200 || (answer.headers.get("content-type") ?? "").includes("text/html")) throw new Error(`no file ${file}`);
  return answer;
}

/** What each style sheet loads: read once. */
const styles = new Map<string, readonly string[]>();

/** Puts what is missing on the device; what is there already is not written again. Returns every file the page needs. */
async function storeFiles(cache: Cache, html: string): Promise<string[]> {
  const there = new Set((await cache.keys()).map((request) => pathOf(request.url)));
  const needed = new Set<string>();
  const store = async (file: string): Promise<void> => {
    if (needed.has(file)) return;
    needed.add(file);
    const isStyle = file.split("?")[0].endsWith(".css");
    if (!there.has(file)) {
      const answer = await load(file);
      if (isStyle) styles.set(file, filesOfStyle(await answer.clone().text(), file));
      await cache.put(file, answer);
    } else if (isStyle && !styles.has(file)) {
      styles.set(file, filesOfStyle((await (await cache.match(file, { ignoreVary: true }))?.text()) ?? "", file));
    }
    await Promise.all((styles.get(file) ?? []).map(store));
  };
  await Promise.all(filesOf(html).map(store));
  return [...needed];
}

/** null: written by a version this one does not know, or by a browser that does not keep it. */
function metaOf(request: Request): CopyMeta | null {
  try {
    return JSON.parse(decodeURIComponent(request.headers.get(META_HEADER) ?? "")) as CopyMeta;
  } catch {
    return null;
  }
}

const isFile = (request: Request): boolean => pathOf(request.url).startsWith("/_next/");

/** Removes the pages that `stored` puts an end to, and the files that no page needs any more. */
async function tidy(cache: Cache, stored: CopyMeta): Promise<void> {
  const requests = await cache.keys();
  const pages = requests.filter((r) => !isFile(r)).map((request) => ({ request, meta: metaOf(request) }));
  const others = pages.filter(({ request }) => pathOf(request.url) !== stored.address);
  const purchases = [stored, ...others.map((p) => p.meta)].filter((m) => m?.kind === "purchase").sort((a, b) => b!.at - a!.at).slice(0, KEPT_PURCHASES);
  // One that does not say which files it needs was stored by another version: it would lose them here, and then not work.
  const stays = others.filter(({ meta }) => meta !== null && Array.isArray(meta.files) && meta.who === stored.who && (meta.kind === "till" || purchases.includes(meta)));
  const needed = new Set([stored, ...stays.map((p) => p.meta!)].flatMap((m) => m.files));
  const gone = requests.filter((r) => (isFile(r) ? !needed.has(pathOf(r.url)) : pathOf(r.url) !== stored.address && !stays.some((p) => p.request === r)));
  await Promise.all(gone.map((request) => cache.delete(request)));
}

export type Renewal =
  /** The copy is of now. */
  | "kept"
  /** The network is there and asks for the PIN. */
  | "login"
  /** The switch is off: nothing is left on the device. */
  | "off"
  /** No network, no room, or a page not worth keeping: what there was stays as it was. */
  | "failed";

async function make(address: string): Promise<Renewal> {
  if (justFull(fullAt)) return "failed";
  const before = epoch();
  let delivered: number;
  try {
    delivered = deliveredSoFar();
  } catch (err) {
    // Written by another version, or damaged: nobody can say what an older copy lacks. All of it goes, and the next one is whole.
    log.warn("offline_pages.deliveries_unreadable", {}, err);
    await forgetCopies();
    return "failed";
  }
  const asked = Date.now();
  let html: string;
  let mark: CopyMark | null;
  try {
    const answer = await fetch(address, { redirect: "manual", cache: "no-store", credentials: "same-origin", headers: { accept: "text/html" }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (answer.type === "opaqueredirect") return "login";
    if (answer.status !== 200) return "failed";
    html = await answer.text();
    mark = markOf(html);
  } catch {
    return "failed";
  }
  if (mark === null) return "failed";
  if (mark === "off") {
    await stopOffline();
    return "off";
  }
  const now = Date.now();
  const known = { address, kind: mark.kind, who: mark.who, label: mark.label, at: mark.at, saved: savedText(mark.at), skew: mark.at - now, until: endOf(mark, isShopTablet(now)), asked, delivered };
  const store = async () => {
    const cache = await caches.open(COPIES);
    const meta: CopyMeta = { ...known, files: await storeFiles(cache, html) };
    // The page last: without its files it would open and not work. On the request as well, so that it can be read without opening the page.
    const headers = { [META_HEADER]: encodeURIComponent(JSON.stringify(meta)) };
    await cache.put(new Request(new URL(address, window.location.origin), { headers }), new Response(withMeta(html, meta), { headers: { ...headers, "content-type": "text/html; charset=utf-8" } }));
    if (epoch() !== before) {
      await cache.delete(address);
      return false;
    }
    await tidy(cache, meta);
    return true;
  };
  try {
    let kept: boolean;
    try {
      kept = await store();
    } catch (err) {
      // The pictures are the first to go.
      if (!isFull(err) || !(await empty(PICTURES))) throw err;
      kept = await store();
    }
    const shop = Number(/^\/pos\/(\d)$/.exec(address)?.[1]);
    if (kept && isShopId(shop)) dropDelivered(shop, delivered);
    return kept ? "kept" : "failed";
  } catch (err) {
    const full = isFull(err);
    log.warn("offline_pages.not_kept", { address, full }, err);
    // No room: all of them go, because the sales that wait to be sent need it more.
    if (full) await makeRoom();
    return "failed";
  }
}

/** One at a time, whichever tab. */
const locked = <T>(work: () => Promise<T>): Promise<T> => ("locks" in navigator ? (navigator.locks.request(LOCK, work) as Promise<T>) : work());

/** Puts the page at `address`, as the server draws it now, on the device. Never throws. */
export async function renewCopy(address: string): Promise<Renewal> {
  if (!supported()) return "failed";
  return locked(() => make(address).catch((): Renewal => "failed"));
}

// ---------------------------------------------------------------------------
// The products' pictures
// ---------------------------------------------------------------------------

/** The address the product has for the picture at `url`, which may come from the image optimiser. */
export function pictureSource(url: string): string {
  const { pathname, searchParams } = new URL(url);
  return pathname === "/_next/image" ? (searchParams.get("url") ?? "") : pathname;
}

async function keepPictures(urls: readonly string[], products: ReadonlySet<string>): Promise<void> {
  if (justFull(fullAt) || justFull(picturesFullAt)) return;
  const before = epoch();
  const cache = await caches.open(PICTURES);
  let total = 0;
  const there = new Set<string>();
  for (const request of await cache.keys()) {
    if (!products.has(pictureSource(request.url))) {
      await cache.delete(request);
      continue;
    }
    there.add(request.url);
    total += Number(request.headers.get(SIZE_HEADER) ?? 0);
  }
  for (const url of urls) {
    if (there.has(url) || !products.has(pictureSource(url))) continue;
    // As the page has it: nothing is loaded twice.
    const answer = await fetch(url, { cache: "force-cache", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch(() => null);
    const type = answer?.headers.get("content-type") ?? "";
    if (answer?.status !== 200 || !type.startsWith("image/")) continue;
    const picture = await answer.blob();
    if (total + picture.size > PICTURES_LIMIT) continue;
    if (epoch() !== before) break;
    await cache.put(new Request(url, { headers: { [SIZE_HEADER]: String(picture.size) } }), new Response(picture, { headers: { "content-type": type } }));
    total += picture.size;
  }
  if (epoch() !== before) await empty(PICTURES);
}

/**
 * Keeps the pictures at `urls`, those a till has on its screen, for a page without a network. `products`: the addresses
 * of all products' pictures; what is no longer among them goes. Never throws.
 */
export async function keepShownPictures(urls: readonly string[], products: ReadonlySet<string>): Promise<void> {
  if (!supported() || !keeping) return;
  const own = urls.filter((url) => new URL(url).origin === window.location.origin);
  await locked(() =>
    keepPictures(own, products).catch(async (err: unknown) => {
      log.warn("offline_pages.pictures_not_kept", { full: isFull(err) }, err);
      if (!isFull(err)) return;
      picturesFullAt = Date.now();
      await empty(PICTURES).catch(() => false);
    }),
  );
}

// ---------------------------------------------------------------------------
// The worker, and the end of it all
// ---------------------------------------------------------------------------

export async function startWorker(): Promise<void> {
  if (!supported()) return;
  try {
    await navigator.serviceWorker.register(WORKER_URL, { scope: "/", updateViaCache: "none" });
  } catch (err) {
    log.warn("offline_pages.no_worker", {}, err);
  }
}

const FORGET_TIMEOUT_MS = 1_500;

/** Somebody leaves or somebody else enters: nothing of what was seen stays. Never throws, never holds anybody up. */
export async function forgetCopies(): Promise<void> {
  if (typeof window === "undefined") return;
  newEpoch();
  try {
    const storage = window.localStorage;
    for (const key of Object.keys(storage)) if (key.startsWith(KEPT_ORDER_PREFIX) || key === KEPT_EVENTS_KEY) storage.removeItem(key);
  } catch (err) {
    log.warn("offline_pages.not_all_forgotten", {}, err);
  }
  if (typeof caches === "undefined") return;
  await Promise.race([
    deleteCopies().catch((err: unknown) => log.warn("offline_pages.not_forgotten", {}, err)),
    new Promise<void>((resolve) => setTimeout(resolve, FORGET_TIMEOUT_MS)),
  ]);
}

/** The switch is off: no copies and no worker. */
export async function stopOffline(): Promise<void> {
  setKeeping(false);
  await forgetCopies();
  if (!supported()) return;
  try {
    const all = await navigator.serviceWorker.getRegistrations();
    await Promise.all(all.map((registration) => registration.unregister()));
  } catch (err) {
    log.warn("offline_pages.worker_stays", {}, err);
  }
}
