import { log } from "@/lib/log";
import { SHOP_TABLET_KEY, SHOP_TABLET_MS, endOf, markOf, type CopyMark } from "./mark";
import { COPY_PREFIX, META_HEADER, type CopyMeta } from "./worker";
import { savedText } from "./words";

/**
 * "Abrir sin red", the page's side (specs/OFFLINE.md): an open page asks the server for itself once more and puts the
 * answer on the device, whole, with every file it needs. worker.ts hands it out when there is no network.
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
  const json = JSON.stringify(meta).replaceAll("<", "\\u003c");
  return html.replace(/<head[^>]*>/, (head) => `${head}<script>window.__huertaCopy=${json};document.currentScript.remove()</script>`);
}

const mine = async (): Promise<string[]> => (await caches.keys()).filter((name) => name.startsWith(COPY_PREFIX));

async function deleteCopies(which: (name: string) => boolean = () => true): Promise<void> {
  await Promise.all((await mine()).filter(which).map((name) => caches.delete(name)));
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
  const known = await caches.match(file, { ignoreVary: true });
  if (known) return known;
  const answer = await fetch(file, { credentials: "same-origin", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (answer.status !== 200 || (answer.headers.get("content-type") ?? "").includes("text/html")) throw new Error(`no file ${file}`);
  return answer;
}

async function fill(name: string, html: string, meta: CopyMeta): Promise<void> {
  const cache = await caches.open(name);
  const store = async (file: string): Promise<void> => {
    const answer = await load(file);
    const css = file.split("?")[0].endsWith(".css") ? await answer.clone().text() : null;
    await cache.put(file, answer);
    if (css !== null) await Promise.all(filesOfStyle(css, file).map(store));
  };
  await Promise.all(filesOf(html).map(store));
  // Last: a copy without its page is not one yet.
  const headers = { "content-type": "text/html; charset=utf-8", [META_HEADER]: encodeURIComponent(JSON.stringify(meta)) };
  await cache.put(meta.address, new Response(withMeta(html, meta), { headers }));
}

/** null: written by a version this one does not know, or not at all. */
function metaOf(page: Response): CopyMeta | null {
  try {
    return JSON.parse(decodeURIComponent(page.headers.get(META_HEADER) ?? "")) as CopyMeta;
  } catch {
    return null;
  }
}

/** Which caches go once the copy called `name` is there. */
async function outdatedBy(meta: CopyMeta, name: string): Promise<(other: string) => boolean> {
  const others = await Promise.all(
    (await mine()).map(async (other) => {
      const page = await (await caches.open(other)).match(other.split("|")[1]);
      return { other, meta: page ? metaOf(page) : null };
    }),
  );
  const purchases = others.filter((o) => o.meta?.kind === "purchase").sort((a, b) => (b.meta?.at ?? 0) - (a.meta?.at ?? 0));
  const spare = new Set(purchases.slice(KEPT_PURCHASES).map((o) => o.other));
  const gone = new Set(others.filter((o) => o.other !== name && (o.meta === null || o.meta.address === meta.address || o.meta.who !== meta.who || spare.has(o.other))).map((o) => o.other));
  return (other) => gone.has(other);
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
  const before = epoch();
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
  const meta: CopyMeta = { address, kind: mark.kind, who: mark.who, label: mark.label, at: mark.at, saved: savedText(mark.at), skew: mark.at - now, until: endOf(mark, isShopTablet(now)) };
  const name = `${COPY_PREFIX}${address}|${String(now).padStart(15, "0")}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await fill(name, html, meta);
    if (epoch() !== before) {
      await caches.delete(name);
      return "failed";
    }
    await deleteCopies(await outdatedBy(meta, name));
    return "kept";
  } catch (err) {
    // No room: all of them go, because the sales that wait to be sent need it more.
    const full = err instanceof DOMException && err.name === "QuotaExceededError";
    log.warn("offline_pages.not_kept", { address, full }, err);
    await deleteCopies((other) => full || other === name).catch(() => undefined);
    return "failed";
  }
}

/** Puts the page at `address`, as the server draws it now, on the device. Never throws. */
export async function renewCopy(address: string): Promise<Renewal> {
  if (!supported()) return "failed";
  const once = () => make(address).catch((): Renewal => "failed");
  return "locks" in navigator ? navigator.locks.request(LOCK, once) : once();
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
  try {
    const storage = window.localStorage;
    storage.setItem(EPOCH_KEY, `${Date.now()}-${Math.random()}`);
    for (const key of Object.keys(storage)) if (key.startsWith(KEPT_ORDER_PREFIX)) storage.removeItem(key);
  } catch (err) {
    log.warn("offline_pages.epoch_not_set", {}, err);
  }
  if (typeof caches === "undefined") return;
  await Promise.race([
    deleteCopies().catch((err: unknown) => log.warn("offline_pages.not_forgotten", {}, err)),
    new Promise<void>((resolve) => setTimeout(resolve, FORGET_TIMEOUT_MS)),
  ]);
}

/** The switch is off: no copies and no worker. */
export async function stopOffline(): Promise<void> {
  await forgetCopies();
  if (!supported()) return;
  try {
    const all = await navigator.serviceWorker.getRegistrations();
    await Promise.all(all.map((registration) => registration.unregister()));
  } catch (err) {
    log.warn("offline_pages.worker_stays", {}, err);
  }
}
