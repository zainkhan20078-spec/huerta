import { requestJson, type FetchLike } from "@/lib/client/request";
import { RecordSaleResponseSchema, type RecordSaleRequest } from "@/lib/contracts";
import { log } from "@/lib/log";
import { clockChangeOfCopy, makeRoom } from "@/lib/offline-pages/copy";
import { chargedIds, logCharged } from "./charged";
import { noteClockMoved, onClockOfNow, sentAt, type ClockChange } from "./clock-moved";
import { openBestSaleStore, type FailedSale, type QueuedSale, type SaleStore, type SaleStoreKind } from "./sale-store";
import { getBrowserClock } from "./till-clock";
import { withRoom } from "./with-room";

/**
 * Offline-resilient queue for record_sale (spec §S6.3): checkout writes the sale
 * durably on the device and returns immediately; this queue delivers it to
 * POST /api/pos/sales whenever the network allows. The server is idempotent on
 * sale_id, so resending after an ambiguous failure can never double-count.
 *
 * Exposed as a tiny external store (subscribe/getSnapshot) for useSyncExternalStore.
 */

export const SALES_ENDPOINT = "/api/pos/sales";
export const SALE_QUEUE_LOCK = "fruterias-sale-queue";
const BROADCAST_CHANNEL = "fruterias-sale-queue";
const REQUEST_TIMEOUT_MS = 15_000;
export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 60_000;

export type SyncClass = "done" | "retry" | "failed" | "auth";

/**
 * The HTTP status of an answered delivery attempt (no answer at all is always a retry):
 * done:   2xx (including duplicate replays)
 * retry:  408, 425, 429, 5xx (transient; keep the sale queued)
 * failed: 400/403/409/422 and other 4xx (permanent for THIS sale; park it in failedSales for staff)
 * auth:   401 only (stop everything, the PIN session must be renewed)
 *
 * 403 is per sale, not per device: /api/pos/sales answers 403 when the session's
 * shop differs from the queued sale's shop_id (e.g. a tablet re-paired to another
 * shop with older sales still queued). Logging in again cannot fix that sale, so
 * it must not block the newer sales queued behind it. A missing or expired
 * session is always 401 (proxy and route).
 */
export function classifySyncResult(status: number): SyncClass {
  if (status >= 200 && status < 300) return "done";
  if (status === 401) return "auth";
  if (status === 408 || status === 425 || status === 429 || status >= 500) return "retry";
  if (status >= 400) return "failed";
  return "retry";
}

/** 2 s, 4 s, 8 s … capped at 60 s. */
export function backoffDelay(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0;
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (consecutiveFailures - 1));
}

/**
 * Whether the wait for the next try is over. No wait is longer than BACKOFF_MAX_MS: when more than that
 * is left, somebody has set the tablet's clock back, and the wait would last until it had caught up.
 */
export function waitIsOver(until: number | null, now: number): boolean {
  return until === null || now >= until || until - now > BACKOFF_MAX_MS;
}

/** Server faults on one sale after which it no longer keeps the ones behind it waiting. */
const STEP_OVER_AFTER = 2;

const isBroken = (sale: QueuedSale): boolean => (sale.server_errors ?? 0) >= STEP_OVER_AFTER;

/** Oldest sale first; ties broken by queue time then id so the order is total. */
export function compareQueuedSales(a: QueuedSale, b: QueuedSale): number {
  return (
    Date.parse(a.request.sold_at) - Date.parse(b.request.sold_at) ||
    Date.parse(a.enqueued_at) - Date.parse(b.enqueued_at) ||
    a.sale_id.localeCompare(b.sale_id)
  );
}

/** What became of a sale: still on this device, confirmed by the server, or refused by it for good. */
export type SaleFate = "waiting" | "sent" | "rejected";

export interface SaleQueueSnapshot {
  pendingCount: number;
  failedCount: number;
  /** Of the pending ones, those the server fails on while it takes others. They go on being tried. */
  stuckCount: number;
  syncing: boolean;
  /** epoch ms of the last moment everything was confirmed by the server. */
  lastSyncedAt: number | null;
  /** 401 received: the session must be renewed before syncing resumes. */
  authError: boolean;
  /** The last delivery attempt could not reach the server. */
  offline: boolean;
  /** epoch ms of the scheduled backoff retry, if any. */
  nextRetryAt: number | null;
  /** The sale this tab stored last. Null before the first, and once staff have discarded it. */
  lastSale: { id: string; fate: SaleFate } | null;
  storage: SaleStoreKind | null;
}

export const INITIAL_QUEUE_SNAPSHOT: SaleQueueSnapshot = Object.freeze({
  pendingCount: 0,
  failedCount: 0,
  stuckCount: 0,
  syncing: false,
  lastSyncedAt: null,
  authError: false,
  offline: false,
  nextRetryAt: null,
  lastSale: null,
  storage: null,
});

/** What one delivery attempt of one sale ended in (see classifySyncResult). */
type SendOutcome =
  | { kind: "done" }
  | { kind: "retry"; reason: string; message: string; offline: boolean }
  | { kind: "failed"; status: number; code: string; message: string }
  | { kind: "auth" };

export interface FlushResult {
  sent: number;
  failed: number;
  stoppedBy: "retry" | "auth" | null;
  skipped: boolean;
}

const NO_RECEIPT = "El servidor no ha confirmado la venta.";

type LockLike = Pick<LockManager, "request">;

interface BroadcastLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((ev: MessageEvent) => void) | null;
}

export interface SaleQueueOptions {
  store: SaleStore | (() => Promise<SaleStore>);
  fetchImpl?: FetchLike;
  /** Called when a sale finds no room on the device: true once there is some more. */
  makeRoom?: () => Promise<boolean>;
  /** navigator.locks; null disables cross-tab locking (tests, old browsers). */
  locks?: LockLike | null;
  now?: () => number;
  /** Schedule backoff retries automatically (browser). Tests drive flush() explicitly. */
  autoRetry?: boolean;
  broadcast?: BroadcastLike | null;
  /** The server has it. Called before it leaves the device, so it is never on neither side. */
  onSent?: (sale: QueuedSale) => void;
  /** `look`: before a sale is timed or sent; `changed`: how the clock was moved before this page was opened. */
  clock?: { look(): void; changed(): ClockChange | null };
}

const onNow = <S extends QueuedSale>(sale: S): S => {
  const sold_at = onClockOfNow(sale.sale_id, sale.request.sold_at);
  return sold_at === sale.request.sold_at ? sale : { ...sale, request: { ...sale.request, sold_at } };
};

export class SaleQueue {
  private snapshot: SaleQueueSnapshot = INITIAL_QUEUE_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private storePromise: Promise<SaleStore> | null = null;
  private readonly storeSource: SaleStore | (() => Promise<SaleStore>);
  private readonly fetchImpl: FetchLike | null;
  private readonly locks: LockLike | null;
  private readonly now: () => number;
  private readonly makeRoom: SaleQueueOptions["makeRoom"];
  private readonly autoRetry: boolean;
  private readonly broadcast: BroadcastLike | null;
  private readonly onSent: (sale: QueuedSale) => void;
  private readonly clock: SaleQueueOptions["clock"];
  /** Both lists as last read or written by this tab. */
  private held: readonly QueuedSale[] = [];
  private inflight: Promise<FlushResult> | null = null;
  private consecutiveFailures = 0;
  /** Nothing is sent before this moment: the last try got no answer, or the server is not well. */
  private closedUntil: number | null = null;
  /** The broken sales are not tried before this one; the others do not wait for it. */
  private brokenUntil: number | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: SaleQueueOptions) {
    this.storeSource = opts.store;
    this.fetchImpl = opts.fetchImpl ?? null;
    this.locks = opts.locks ?? null;
    this.now = opts.now ?? (() => Date.now());
    this.makeRoom = opts.makeRoom;
    this.autoRetry = opts.autoRetry ?? false;
    this.broadcast = opts.broadcast ?? null;
    this.onSent = opts.onSent ?? (() => undefined);
    this.clock = opts.clock;
    if (this.broadcast) {
      this.broadcast.onmessage = () => {
        void this.refresh();
      };
    }
  }

  // -- external store -------------------------------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): SaleQueueSnapshot => this.snapshot;

  private set(patch: Partial<SaleQueueSnapshot>): void {
    const next = { ...this.snapshot, ...patch };
    const changed = (Object.keys(patch) as Array<keyof SaleQueueSnapshot>).some((k) => next[k] !== this.snapshot[k]);
    if (!changed) return;
    this.snapshot = next;
    for (const l of this.listeners) l();
  }

  private store(): Promise<SaleStore> {
    if (!this.storePromise) {
      const src = this.storeSource;
      this.storePromise = (typeof src === "function" ? src() : Promise.resolve(src)).then(async (s) => {
        // Before anything new is timed or sent: what is there was timed by the clock as it was.
        const change = this.clock?.changed();
        if (change) {
          await Promise.all([s.list(), s.listFailed()]).then(
            ([pending, failed]) => this.noteMoved(change, [...pending, ...failed]),
            // Selling goes on.
            (err: unknown) => log.warn("pos.sale_queue.clock_not_noted", {}, err),
          );
        }
        this.set({ storage: s.kind });
        return s;
      });
    }
    return this.storePromise;
  }

  private noteMoved(change: ClockChange, sales: readonly QueuedSale[]): void {
    noteClockMoved("sales", change, [...sales.map((s) => s.sale_id), ...chargedIds()]);
  }

  /** Somebody has moved the clock while this page is open. */
  clockMoved(change: ClockChange): void {
    this.noteMoved(change, this.held);
    void this.refresh();
  }

  /** Re-reads the counts from storage (other tabs may have changed them). */
  async refresh(): Promise<void> {
    const store = await this.store();
    const [pending, failed] = await Promise.all([store.list(), store.listFailed()]);
    this.set(this.counted(pending, failed));
  }

  /** What the two lists say, whichever tab changed them. The last sale is on neither once the server has it. */
  private counted(pending: readonly QueuedSale[], failed: readonly FailedSale[]): Pick<SaleQueueSnapshot, "pendingCount" | "failedCount" | "stuckCount" | "lastSale"> {
    this.held = [...pending, ...failed].map(onNow);
    const last = this.snapshot.lastSale;
    const on = (sales: readonly QueuedSale[]) => sales.some((s) => s.sale_id === last?.id);
    const fate = on(pending) ? "waiting" : on(failed) ? "rejected" : "sent";
    return { pendingCount: pending.length, failedCount: failed.length, stuckCount: pending.filter((s) => s.passed).length, lastSale: last === null || last.fate === fate ? last : { ...last, fate } };
  }

  /** The sales the server does not have yet, waiting or refused; sold_at by the clock of now. */
  unsentSales(): readonly QueuedSale[] {
    return this.held;
  }

  private notifyOtherTabs(): void {
    try {
      this.broadcast?.postMessage("changed");
    } catch {
      // Closed channel during unload: other tabs reconcile on their next tick.
    }
  }

  // -- operations -----------------------------------------------------------

  /**
   * Stores the sale durably. Resolves only after the storage transaction has
   * committed, so the caller may clear the ticket afterwards. Rejects on
   * storage failure (the ticket must then be kept).
   */
  async enqueue(request: RecordSaleRequest): Promise<void> {
    // This sale is of the clock of now: a change is noted before it is among the others.
    this.clock?.look();
    const store = await this.store();
    const sale: QueuedSale = {
      sale_id: request.sale_id,
      request,
      enqueued_at: new Date(this.now()).toISOString(),
      attempts: 0,
      last_error: null,
    };
    await withRoom(() => store.put(sale), this.makeRoom);
    this.held = [...this.held, sale];
    this.set({ pendingCount: this.snapshot.pendingCount + 1, lastSale: { id: sale.sale_id, fate: "waiting" } });
    this.notifyOtherTabs();
    void this.refresh();
  }

  async listFailed(): Promise<FailedSale[]> {
    return (await (await this.store()).listFailed()).map(onNow).sort((a, b) => compareQueuedSales(a, b));
  }

  /** Staff tapped "Reintentar" on a failed sale: back to pending and send now. */
  async retryFailed(saleId: string): Promise<FlushResult> {
    await (await this.store()).requeueFailed(saleId);
    await this.refresh();
    this.notifyOtherTabs();
    return this.flush({ force: true });
  }

  /** Staff confirmed discarding a sale the server permanently rejected. */
  async discardFailed(saleId: string): Promise<void> {
    await (await this.store()).removeFailed(saleId);
    // On neither list now, but never sent.
    if (this.snapshot.lastSale?.id === saleId) this.set({ lastSale: null });
    await this.refresh();
    this.notifyOtherTabs();
  }

  /**
   * A till (re)mounted: re-read the counts and make ONE forced delivery attempt.
   * The queue is a per-tab singleton that survives client-side navigations, so a
   * previous 401 (authError) is still set when the cashier comes back from the
   * PIN screen; an unforced flush would be skipped forever. If the session is
   * still invalid the attempt simply sets authError again.
   */
  async resume(): Promise<FlushResult> {
    await this.refresh();
    return this.flush({ force: true });
  }

  /**
   * Sends pending sales one by one, oldest sold_at first. One the server has failed on twice is stepped over:
   * it stays, is tried again on a wait of its own, and never holds up the others. Concurrent calls in
   * this tab share one run; navigator.locks keeps other tabs from sending the
   * same sales at the same time. `force` ignores the backoff window and a
   * previous auth error (used for "online" events and manual retries); `due` only the
   * window, for the timer that has just measured it.
   */
  flush(opts: { force?: boolean; due?: boolean; fetchImpl?: FetchLike } = {}): Promise<FlushResult> {
    if (this.inflight) return this.inflight;
    const skipped: FlushResult = { sent: 0, failed: 0, stoppedBy: null, skipped: true };
    const fetchImpl = opts.fetchImpl ?? this.fetchImpl;
    if (!fetchImpl) return Promise.resolve(skipped);
    if (!opts.force) {
      if (this.snapshot.authError) return Promise.resolve(skipped);
      if (!opts.due && !waitIsOver(this.closedUntil, this.now())) return Promise.resolve(skipped);
    }
    const broken = opts.force || opts.due || waitIsOver(this.brokenUntil, this.now());
    const run = async (): Promise<FlushResult> => {
      try {
        const work = () => this.drain(fetchImpl, broken);
        return this.locks ? await this.locks.request(SALE_QUEUE_LOCK, work) : await work();
      } catch (err) {
        // Storage failure: nothing was lost (sales stay where they were); try again later.
        log.warn("pos.sale_queue.flush_failed", {}, err);
        this.consecutiveFailures += 1;
        this.scheduleRetry(backoffDelay(this.consecutiveFailures));
        return { sent: 0, failed: 0, stoppedBy: "retry", skipped: false };
      } finally {
        this.inflight = null;
        this.set({ syncing: false });
      }
    };
    this.inflight = run();
    return this.inflight;
  }

  private async drain(fetchImpl: FetchLike, withBroken: boolean): Promise<FlushResult> {
    const store = await this.store();
    const result: FlushResult = { sent: 0, failed: 0, stoppedBy: null, skipped: false };
    const attempted = new Set<string>();
    /** Broken sales met in a row. */
    let row = 0;
    let probing = false;
    this.set({ authError: false });

    for (;;) {
      // Re-list each round: another tab may have sent some, and new sales may have been queued meanwhile.
      const waiting = (await store.list()).filter((s) => !attempted.has(s.sale_id) && (withBroken || !isBroken(s))).sort(compareQueuedSales);
      let next = waiting.at(0);
      if (row >= 2) {
        // It may be the server and not these sales. The one it has failed on least decides, so that none is passed over for ever.
        next = waiting.reduce<QueuedSale | undefined>((least, s) => (least === undefined || (s.server_errors ?? 0) < (least.server_errors ?? 0) ? s : least), undefined);
        probing = true;
      }
      if (!next) break;
      attempted.add(next.sale_id);
      this.set({ syncing: true });

      const outcome = await this.send(fetchImpl, next);
      if (outcome.kind === "done") {
        this.onSent(next);
        await store.remove(next.sale_id);
        result.sent += 1;
        this.consecutiveFailures = 0;
        this.closedUntil = null;
        [row, probing] = [0, false];
        this.set({ offline: false });
        continue;
      }
      if (outcome.kind === "failed") {
        await store.moveToFailed({
          ...next,
          attempts: next.attempts + 1,
          failed_at: new Date(this.now()).toISOString(),
          http_status: outcome.status,
          error_code: outcome.code,
          error_message: outcome.message,
          last_error: outcome.code,
        });
        result.failed += 1;
        [row, probing] = [0, false];
        this.set({ offline: false });
        continue;
      }
      if (outcome.kind === "auth") {
        this.set({ authError: true, offline: false });
        result.stoppedBy = "auth";
        break;
      }
      // retry: keep it.
      const tried: QueuedSale = { ...next, attempts: next.attempts + 1, last_error: outcome.reason };
      if (!outcome.offline) Object.assign(tried, { server_errors: (next.server_errors ?? 0) + 1, last_message: outcome.message });
      await store.put(tried);
      if (!outcome.offline && isBroken(tried) && !probing) {
        row += 1;
        this.set({ offline: false });
        continue;
      }
      // Back off, and stop (no point hammering a server we cannot reach).
      this.consecutiveFailures += 1;
      this.scheduleRetry(backoffDelay(this.consecutiveFailures));
      this.set({ offline: outcome.offline });
      result.stoppedBy = "retry";
      break;
    }

    if (result.sent > 0) {
      for (const sale of await store.list()) if (isBroken(sale) && !sale.passed) await store.put({ ...sale, passed: true });
    }
    const [pending, failed] = await Promise.all([store.list(), store.listFailed()]);
    if (result.stoppedBy === null) this.planBroken(pending.filter(isBroken), withBroken);
    this.set({
      ...this.counted(pending, failed),
      ...(pending.length === 0 && result.stoppedBy === null ? { lastSyncedAt: this.now() } : {}),
    });
    if (result.sent > 0 || result.failed > 0) this.notifyOtherTabs();
    return result;
  }

  /** After a run that ended well for the others: when the broken ones are tried again. */
  private planBroken(broken: readonly QueuedSale[], tried: boolean): void {
    this.closedUntil = null;
    if (broken.length === 0) {
      this.brokenUntil = null;
      this.clearTimer();
    } else if (tried || this.brokenUntil === null || this.retryTimer === null) {
      const delay = backoffDelay(Math.min(...broken.map((s) => s.server_errors ?? 0)));
      this.brokenUntil = this.now() + delay;
      this.startTimer(delay);
    }
    // While others get through, the till is neither offline nor waiting: stuckCount says it.
    this.set({ nextRetryAt: broken.some((s) => !s.passed) ? this.brokenUntil : null });
  }

  private async send(fetchImpl: FetchLike, sale: QueuedSale): Promise<SendOutcome> {
    this.clock?.look();
    const result = await requestJson(SALES_ENDPOINT, {
      method: "POST",
      // What the tablet's clock reads at this try: the server puts sold_at right with it (src/lib/closing/clock.ts).
      json: { ...sale.request, sent_at: sentAt(sale.sale_id, this.now()) } satisfies RecordSaleRequest,
      schema: RecordSaleResponseSchema,
      timeoutMs: REQUEST_TIMEOUT_MS,
      fetchImpl,
    });
    if (result.ok) {
      // A 2xx proves delivery only with this sale's acknowledgement; resending is safe (idempotent).
      return result.data.sale_id === sale.sale_id ? { kind: "done" } : { kind: "retry", reason: "INVALID_ACK", message: NO_RECEIPT, offline: false };
    }
    // No answer at all (NETWORK, TIMEOUT): as far as the till can tell, the device is offline.
    if (result.status === null) return { kind: "retry", reason: result.code, message: result.message, offline: true };
    // A 2xx whose body is not an acknowledgement (e.g. a login page after a redirect) was never delivered.
    if (result.code === "INVALID_RESPONSE") return { kind: "retry", reason: "INVALID_ACK", message: NO_RECEIPT, offline: false };
    const cls = classifySyncResult(result.status);
    if (cls === "auth") return { kind: "auth" };
    if (cls === "failed") return { kind: "failed", status: result.status, code: result.code, message: result.message };
    return { kind: "retry", reason: result.code, message: result.message, offline: false };
  }

  private scheduleRetry(delayMs: number): void {
    this.closedUntil = this.now() + delayMs;
    this.set({ nextRetryAt: this.closedUntil });
    this.startTimer(delayMs);
  }

  private clearTimer(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private startTimer(delayMs: number): void {
    this.clearTimer();
    if (!this.autoRetry) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush({ due: true });
    }, delayMs);
  }

  /** Releases timers and the cross-tab channel (tests / teardown). */
  dispose(): void {
    this.clearTimer();
    if (this.broadcast) {
      this.broadcast.onmessage = null;
      this.broadcast.close();
    }
    this.listeners.clear();
  }
}

// ---------------------------------------------------------------------------
// Browser singleton (one queue per tab, shared by every POS component)
// ---------------------------------------------------------------------------

let browserQueue: SaleQueue | null = null;

export function getBrowserSaleQueue(): SaleQueue {
  if (typeof window === "undefined") throw new Error("getBrowserSaleQueue() is browser-only");
  if (!browserQueue) {
    browserQueue = new SaleQueue({
      store: openBestSaleStore,
      fetchImpl: (input, init) => fetch(input, init),
      makeRoom,
      locks: "locks" in navigator ? navigator.locks : null,
      autoRetry: true,
      broadcast: typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(BROADCAST_CHANNEL) : null,
      onSent: logCharged,
      clock: { look: () => getBrowserClock().look(), changed: clockChangeOfCopy },
    });
  }
  return browserQueue;
}
