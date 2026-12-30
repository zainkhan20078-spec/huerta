import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { z } from "zod";
import { QuestionSchema, TillEventSchema } from "@/lib/closing/events";
import { log, zodSummary } from "@/lib/log";

/**
 * Where the tablet keeps the entries the server does not have yet: a database of its own, so that the
 * one with the sales never changes its version (raising it while an older page is open would block
 * "Cobrar"). Every change is one transaction that reads what is there first: two tabs, or "Deshacer" and
 * the end of its ten seconds, cannot both win. There is no second place to store: a failure is reported.
 */

const LabelSchema = z.object({ title: z.string(), detail: z.string() });

export const StoredEntrySchema = z.object({
  id: z.string(),
  /** The order on this tablet. */
  seq: z.number(),
  state: z.enum(["held", "pending", "question", "refused"]),
  event: TillEventSchema,
  label: LabelSchema,
  /** Tries the server answered with a fault of its own. */
  attempts: z.number().int().nonnegative(),
  /** The error of the tablet's clock when it was noted, in ms, if that was certain: its times plus this stand for good. */
  clock_error: z.number().optional(),
  hold_until: z.number().optional(),
  question: QuestionSchema.optional(),
  refusal: z.object({ status: z.number().int(), code: z.string(), message: z.string() }).optional(),
});
export type StoredEntry = z.infer<typeof StoredEntrySchema>;

export interface StoredEntries {
  /** Lowest seq first. */
  entries: readonly StoredEntry[];
  /** Written by another version of the app: they stay as they are and count as waiting. */
  unreadable: readonly { id: string; seq: number }[];
}

export interface StoreChange<T> {
  put?: readonly StoredEntry[];
  remove?: readonly string[];
  result: T;
}

export interface StoreAnswer<T> {
  result: T;
  /** Everything there is after the change. */
  after: StoredEntries;
  /** The database had to be made anew: whatever was in it before is gone. */
  fresh: boolean;
}

export interface OutboxStore {
  read(): Promise<StoreAnswer<null>>;
  /** One transaction. `decide` sees everything and must not wait for anything. Resolves once it is on the disk. */
  change<T>(decide: (now: StoredEntries) => StoreChange<T>): Promise<StoreAnswer<T>>;
}

/** Equal as JSON, whatever the order of the keys. */
function sameData(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => sameData(left[key], right[key]));
}

/** A newer version may write what this one would drop when it sends: then the entry is not for this one to touch. */
export function readEntries(raw: readonly unknown[]): StoredEntries {
  const entries: StoredEntry[] = [];
  const unreadable: { id: string; seq: number }[] = [];
  for (const value of raw) {
    const parsed = StoredEntrySchema.safeParse(value);
    if (parsed.success && sameData(parsed.data, value)) {
      entries.push(parsed.data);
      continue;
    }
    const { id, seq } = (value ?? {}) as { id?: unknown; seq?: unknown };
    unreadable.push({ id: String(id), seq: typeof seq === "number" ? seq : 0 });
    log.warn("pos.outbox.unreadable_entry", { issues: parsed.success ? "unknown fields" : zodSummary(parsed.error) });
  }
  return { entries: entries.sort((a, b) => a.seq - b.seq), unreadable };
}

function afterChange(now: StoredEntries, { put = [], remove = [] }: StoreChange<unknown>): StoredEntries {
  const gone = new Set([...remove, ...put.map((e) => e.id)]);
  return { entries: [...now.entries.filter((e) => !gone.has(e.id)), ...put].sort((a, b) => a.seq - b.seq), unreadable: now.unreadable.filter((e) => !gone.has(e.id)) };
}

/** For tests: raw values, as in the browser. */
export class MemoryOutboxStore implements OutboxStore {
  readonly rows = new Map<string, unknown>();
  private fresh = true;

  /** As when the browser clears its storage. */
  wipe(): void {
    this.rows.clear();
    this.fresh = true;
  }

  read(): Promise<StoreAnswer<null>> {
    return this.change(() => ({ result: null }));
  }

  async change<T>(decide: (now: StoredEntries) => StoreChange<T>): Promise<StoreAnswer<T>> {
    const now = readEntries([...this.rows.values()].map((v) => structuredClone(v)));
    const change = decide(now);
    for (const id of change.remove ?? []) this.rows.delete(id);
    for (const entry of change.put ?? []) this.rows.set(entry.id, structuredClone(entry));
    const fresh = this.fresh;
    this.fresh = false;
    return { result: change.result, after: afterChange(now, change), fresh };
  }
}

export const OUTBOX_DB = "huerta-outbox";
const OUTBOX_VERSION = 1;
/** A browser that does not answer has no storage for us. Nothing has been written yet at that point. */
const OPEN_TIMEOUT_MS = 5_000;

interface OutboxDb extends DBSchema {
  entries: { key: string; value: StoredEntry };
}

export class IdbOutboxStore implements OutboxStore {
  private opening: Promise<IDBPDatabase<OutboxDb>> | null = null;
  private fresh = false;

  private db(): Promise<IDBPDatabase<OutboxDb>> {
    if (this.opening) return this.opening;
    let late = false;
    const forget = () => {
      if (this.opening === opening) this.opening = null;
    };
    const opened = openDB<OutboxDb>(OUTBOX_DB, OUTBOX_VERSION, {
      upgrade: (db) => {
        db.createObjectStore("entries", { keyPath: "id" });
        this.fresh = true;
      },
      // A newer page, or the browser clearing its data, must not wait for this one.
      blocking: (_current, _next, event) => {
        forget();
        (event.target as IDBDatabase).close();
      },
      terminated: forget,
    });
    const opening = new Promise<IDBPDatabase<OutboxDb>>((resolve, reject) => {
      const timer = setTimeout(() => {
        late = true;
        reject(new Error("huerta-outbox does not open"));
      }, OPEN_TIMEOUT_MS);
      opened.then(
        (db) => (late ? db.close() : resolve(db)),
        (err: unknown) => reject(err instanceof Error ? err : new Error(String(err))),
      ).finally(() => clearTimeout(timer));
    });
    this.opening = opening;
    opening.catch(forget);
    return opening;
  }

  private async begin(mode: "readonly" | "readwrite") {
    const start = async () => (await this.db()).transaction("entries", mode, { durability: "strict" });
    try {
      return await start();
    } catch (err) {
      // The connection was closed under us. Nothing had begun: open it again, once.
      if (!(err instanceof DOMException) || err.name !== "InvalidStateError") throw err;
      this.opening = null;
      return start();
    }
  }

  private answer<T>(result: T, after: StoredEntries): StoreAnswer<T> {
    const fresh = this.fresh;
    this.fresh = false;
    return { result, after, fresh };
  }

  async read(): Promise<StoreAnswer<null>> {
    const tx = await this.begin("readonly");
    const [raw] = await Promise.all([tx.store.getAll(), tx.done]);
    return this.answer(null, readEntries(raw));
  }

  async change<T>(decide: (now: StoredEntries) => StoreChange<T>): Promise<StoreAnswer<T>> {
    const tx = await this.begin("readwrite");
    // Heard here, so that an aborted transaction is never an unhandled rejection.
    const done = tx.done.then(() => null, (err: unknown) => err ?? new Error("aborted"));
    let now: StoredEntries;
    let change: StoreChange<T>;
    try {
      now = readEntries(await tx.objectStore("entries").getAll());
      change = decide(now);
      const store = tx.objectStore("entries") as unknown as { put(value: StoredEntry): Promise<unknown>; delete(key: string): Promise<unknown> };
      await Promise.all([...(change.remove ?? []).map((id) => store.delete(id)), ...(change.put ?? []).map((entry) => store.put(entry))]);
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Already aborted: that is why we are here.
      }
      await done;
      throw err;
    }
    const failure = await done;
    if (failure !== null) throw failure;
    return this.answer(change.result, afterChange(now, change));
  }
}
