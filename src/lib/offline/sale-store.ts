import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { z } from "zod";
import { RecordSaleRequestSchema, UuidSchema, type RecordSaleRequest } from "@/lib/contracts";
import { log, zodSummary } from "@/lib/log";

/**
 * Durable storage for sales waiting to reach the server (spec §S6.3).
 *
 * Backends, best first: IndexedDB ("fruterias-pos": pendingSales / failedSales,
 * keyPath sale_id, strict durability) -> localStorage -> memory (last resort,
 * not durable; the UI warns about it). Everything read back from storage is
 * Zod-parsed: storage is shared with other code/versions and is untrusted.
 */

export interface QueuedSale {
  sale_id: string;
  request: RecordSaleRequest;
  /** ISO time the sale was queued on this device. */
  enqueued_at: string;
  attempts: number;
  last_error: string | null;
  /** How often the server has answered this sale with a fault of its own. No answer at all says nothing about it. */
  server_errors?: number;
  /** What the server said the last time, in Spanish. */
  last_message?: string;
  /** Others have reached the server while it failed on this one. */
  passed?: boolean;
  /** The error of the tablet's clock when it was sold, in ms, if that was certain: sold_at plus this is its time, for good. */
  clock_error?: number;
}

export interface FailedSale extends QueuedSale {
  failed_at: string;
  /** HTTP status of the permanent rejection (400/409/422 …). */
  http_status: number;
  error_code: string;
  /** Spanish message from the server, shown to staff. */
  error_message: string;
}

export const QueuedSaleSchema = z.object({
  sale_id: UuidSchema,
  request: RecordSaleRequestSchema,
  enqueued_at: z.string(),
  attempts: z.number().int().nonnegative(),
  last_error: z.string().nullable(),
  server_errors: z.number().int().nonnegative().optional(),
  last_message: z.string().optional(),
  passed: z.boolean().optional(),
  clock_error: z.number().optional(),
});

export const FailedSaleSchema = QueuedSaleSchema.extend({
  failed_at: z.string(),
  http_status: z.number().int(),
  error_code: z.string(),
  error_message: z.string(),
});

export type SaleStoreKind = "indexeddb" | "localstorage" | "memory";

export interface SaleStore {
  readonly kind: SaleStoreKind;
  /** Resolves only once the sale is durably stored. */
  put(sale: QueuedSale): Promise<void>;
  list(): Promise<QueuedSale[]>;
  remove(saleId: string): Promise<void>;
  /** Atomically moves a pending sale to the failed store. */
  moveToFailed(sale: FailedSale): Promise<void>;
  listFailed(): Promise<FailedSale[]>;
  removeFailed(saleId: string): Promise<void>;
  /** Atomically moves a failed sale back to pending (attempts reset). Returns null if absent. */
  requeueFailed(saleId: string): Promise<QueuedSale | null>;
}

function parseAll<T>(schema: z.ZodType<T>, values: readonly unknown[], label: string): T[] {
  const out: T[] = [];
  for (const v of values) {
    const r = schema.safeParse(v);
    if (r.success) out.push(r.data);
    else log.warn("pos.sale_store.unreadable_entry", { store: label, issues: zodSummary(r.error) });
  }
  return out;
}

function toPending(failed: FailedSale): QueuedSale {
  return { sale_id: failed.sale_id, request: failed.request, enqueued_at: failed.enqueued_at, attempts: 0, last_error: null, ...(failed.clock_error === undefined ? {} : { clock_error: failed.clock_error }) };
}

// ---------------------------------------------------------------------------
// Memory (tests, SSR, last-resort fallback)
// ---------------------------------------------------------------------------

export class MemorySaleStore implements SaleStore {
  readonly kind: SaleStoreKind = "memory";
  private readonly pending = new Map<string, QueuedSale>();
  private readonly failed = new Map<string, FailedSale>();

  async put(sale: QueuedSale): Promise<void> {
    this.pending.set(sale.sale_id, structuredClone(sale));
  }
  async list(): Promise<QueuedSale[]> {
    return [...this.pending.values()].map((s) => structuredClone(s));
  }
  async remove(saleId: string): Promise<void> {
    this.pending.delete(saleId);
  }
  async moveToFailed(sale: FailedSale): Promise<void> {
    this.failed.set(sale.sale_id, structuredClone(sale));
    this.pending.delete(sale.sale_id);
  }
  async listFailed(): Promise<FailedSale[]> {
    return [...this.failed.values()].map((s) => structuredClone(s));
  }
  async removeFailed(saleId: string): Promise<void> {
    this.failed.delete(saleId);
  }
  async requeueFailed(saleId: string): Promise<QueuedSale | null> {
    const f = this.failed.get(saleId);
    if (!f) return null;
    const p = toPending(f);
    this.pending.set(saleId, p);
    this.failed.delete(saleId);
    return structuredClone(p);
  }
}

// ---------------------------------------------------------------------------
// localStorage
// ---------------------------------------------------------------------------

const LS_PENDING_KEY = "fruterias-pos.pendingSales";
const LS_FAILED_KEY = "fruterias-pos.failedSales";

export class LocalStorageSaleStore implements SaleStore {
  readonly kind: SaleStoreKind = "localstorage";

  constructor(private readonly storage: Storage) {}

  private read(key: string): unknown[] {
    const raw = this.storage.getItem(key);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      log.warn("pos.sale_store.corrupted_local_queue", { key });
      return [];
    }
  }

  /**
   * Everything but this sale, also what this version cannot read (a sale by unit, after a step back to an older
   * one): it is written back as it was, or the next sale would erase it.
   */
  private others(key: string, saleId: string): unknown[] {
    return this.read(key).filter((v) => (v as { sale_id?: unknown } | null)?.sale_id !== saleId);
  }

  private readPending(): QueuedSale[] {
    return parseAll(QueuedSaleSchema, this.read(LS_PENDING_KEY), "pending");
  }

  private readFailed(): FailedSale[] {
    return parseAll(FailedSaleSchema, this.read(LS_FAILED_KEY), "failed");
  }

  /** setItem is synchronous and throws on quota errors, which the caller must see. */
  private write(key: string, values: readonly unknown[]): void {
    this.storage.setItem(key, JSON.stringify(values));
  }

  async put(sale: QueuedSale): Promise<void> {
    this.write(LS_PENDING_KEY, [...this.others(LS_PENDING_KEY, sale.sale_id), sale]);
  }
  async list(): Promise<QueuedSale[]> {
    return this.readPending();
  }
  async remove(saleId: string): Promise<void> {
    this.write(LS_PENDING_KEY, this.others(LS_PENDING_KEY, saleId));
  }
  async moveToFailed(sale: FailedSale): Promise<void> {
    // Failed first: a crash between the two writes leaves a duplicate (harmless, idempotent), never a loss.
    this.write(LS_FAILED_KEY, [...this.others(LS_FAILED_KEY, sale.sale_id), sale]);
    await this.remove(sale.sale_id);
  }
  async listFailed(): Promise<FailedSale[]> {
    return this.readFailed();
  }
  async removeFailed(saleId: string): Promise<void> {
    this.write(LS_FAILED_KEY, this.others(LS_FAILED_KEY, saleId));
  }
  async requeueFailed(saleId: string): Promise<QueuedSale | null> {
    const f = this.readFailed().find((s) => s.sale_id === saleId);
    if (!f) return null;
    const p = toPending(f);
    await this.put(p);
    await this.removeFailed(saleId);
    return p;
  }
}

// ---------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------

export const IDB_NAME = "fruterias-pos";
const IDB_VERSION = 1;

interface PosDb extends DBSchema {
  pendingSales: { key: string; value: QueuedSale };
  failedSales: { key: string; value: FailedSale };
}

const STRICT: IDBTransactionOptions = { durability: "strict" };

export class IdbSaleStore implements SaleStore {
  readonly kind: SaleStoreKind = "indexeddb";
  private dbPromise: Promise<IDBPDatabase<PosDb>> | null = null;

  /** Opens lazily and reopens after the browser terminates the connection. */
  private db(): Promise<IDBPDatabase<PosDb>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<PosDb>(IDB_NAME, IDB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains("pendingSales")) db.createObjectStore("pendingSales", { keyPath: "sale_id" });
          if (!db.objectStoreNames.contains("failedSales")) db.createObjectStore("failedSales", { keyPath: "sale_id" });
        },
        terminated: () => {
          this.dbPromise = null;
        },
      }).catch((err: unknown) => {
        this.dbPromise = null;
        throw err;
      });
    }
    return this.dbPromise;
  }

  /** Fails fast when IndexedDB is unusable (private mode, blocked storage). */
  async probe(): Promise<void> {
    await this.db();
  }

  async put(sale: QueuedSale): Promise<void> {
    const tx = (await this.db()).transaction("pendingSales", "readwrite", STRICT);
    await Promise.all([tx.store.put(sale), tx.done]);
  }
  async list(): Promise<QueuedSale[]> {
    return parseAll(QueuedSaleSchema, await (await this.db()).getAll("pendingSales"), "pending");
  }
  async remove(saleId: string): Promise<void> {
    const tx = (await this.db()).transaction("pendingSales", "readwrite", STRICT);
    await Promise.all([tx.store.delete(saleId), tx.done]);
  }
  async moveToFailed(sale: FailedSale): Promise<void> {
    const tx = (await this.db()).transaction(["pendingSales", "failedSales"], "readwrite", STRICT);
    await Promise.all([tx.objectStore("failedSales").put(sale), tx.objectStore("pendingSales").delete(sale.sale_id), tx.done]);
  }
  async listFailed(): Promise<FailedSale[]> {
    return parseAll(FailedSaleSchema, await (await this.db()).getAll("failedSales"), "failed");
  }
  async removeFailed(saleId: string): Promise<void> {
    const tx = (await this.db()).transaction("failedSales", "readwrite", STRICT);
    await Promise.all([tx.store.delete(saleId), tx.done]);
  }
  async requeueFailed(saleId: string): Promise<QueuedSale | null> {
    const tx = (await this.db()).transaction(["pendingSales", "failedSales"], "readwrite", STRICT);
    const failedStore = tx.objectStore("failedSales");
    const parsed = FailedSaleSchema.safeParse(await failedStore.get(saleId));
    if (!parsed.success) {
      await tx.done;
      return null;
    }
    const pending = toPending(parsed.data);
    await Promise.all([tx.objectStore("pendingSales").put(pending), failedStore.delete(saleId), tx.done]);
    return pending;
  }
}

// ---------------------------------------------------------------------------
// Backend selection
// ---------------------------------------------------------------------------

function usableLocalStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const probeKey = "fruterias-pos.probe";
    window.localStorage.setItem(probeKey, "1");
    window.localStorage.removeItem(probeKey);
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Moves sales left in a fallback backend (e.g. IndexedDB was briefly unavailable) into the primary one. */
async function drainInto(target: SaleStore, source: SaleStore): Promise<void> {
  for (const sale of await source.list()) {
    await target.put(sale);
    await source.remove(sale.sale_id);
  }
  for (const failed of await source.listFailed()) {
    await target.put(failed);
    await target.moveToFailed(failed);
    await source.removeFailed(failed.sale_id);
  }
}

export async function openBestSaleStore(): Promise<SaleStore> {
  const ls = usableLocalStorage();
  if (typeof indexedDB !== "undefined") {
    try {
      const idb = new IdbSaleStore();
      await idb.probe();
      if (ls) {
        await drainInto(idb, new LocalStorageSaleStore(ls)).catch((err: unknown) => {
          log.warn("pos.sale_store.migration_failed", {}, err);
        });
      }
      return idb;
    } catch (err) {
      log.warn("pos.sale_store.indexeddb_unavailable", {}, err);
    }
  }
  if (ls) return new LocalStorageSaleStore(ls);
  return new MemorySaleStore();
}
