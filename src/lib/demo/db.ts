import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { MIGRATIONS_DIR, migrationFiles, readScript, schemaScripts, STUBS_FILE, type SqlScript } from "../../../scripts/lib/schema.mjs";
import { log } from "../log";
import { demoDataDir, demoProjectRoot } from "./config";

/**
 * In-process Postgres (PGlite) for the local demo backend.
 *
 * - One instance per data directory, kept on `globalThis` so it survives Next.js dev HMR
 *   (PGlite is single-connection: two instances on one directory would corrupt it).
 * - Persisted at `<dataDir>/pgdata`, built from schemaScripts() (scripts/lib/schema.mjs:
 *   supabase/local-stubs.sql, then every `supabase/migrations/*.sql` sorted by name) and
 *   `supabase/seed.sql`, read from disk at runtime (never bundled).
 * - `<dataDir>/schema.sha256` holds the hash of those SQL files. When it differs (or a previous
 *   bootstrap did not finish) `pgdata/` and `storage/` are wiped and rebuilt. getDemoDb() also
 *   notices SQL edits while the dev server runs (cheap mtime/size check, at most once a second).
 * - Every access goes through a promise-chain mutex.
 * - `<dataDir>/open-by.pid` names the process that has it open: a second one (another `next dev`, a second run of the browser
 *   suite) is refused. PGlite does not notice it, and each would go on with its own copy of the data.
 */

export type { Transaction } from "@electric-sql/pglite";
export type { SqlScript } from "../../../scripts/lib/schema.mjs";

const SEED_FILE = "supabase/seed.sql";

export interface DemoDbOptions {
  /** Directory owning `pgdata/`, `schema.sha256` and the storage emulation's `storage/`. */
  dataDir: string;
  /** Project root containing `supabase/local-stubs.sql`, `supabase/migrations` and `supabase/seed.sql`. */
  projectRoot: string;
  /**
   * Overrides the scripts applied after the Supabase stubs (default: migrations + seed).
   * Used by tests to bootstrap a self-contained fixture schema.
   */
  scripts?: () => SqlScript[];
}

export interface DemoDb {
  readonly dataDir: string;
  /** Single statement (or parameterized query) outside an explicit transaction. */
  query<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  /** BEGIN … COMMIT around `fn` (ROLLBACK when it throws or calls tx.rollback()). */
  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export class DemoBootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemoBootstrapError";
  }
}

export const SCHEMA_HASH_FILE = "schema.sha256";
export const OWNER_FILE = "open-by.pid";
const LIVE_CHECK_INTERVAL_MS = 1000;

/** The process that has the folder open, when it is another one and still runs. */
function otherOwner(dataDir: string): number | null {
  let pid: number;
  try {
    pid = Number(readFileSync(path.join(dataDir, OWNER_FILE), "utf8"));
  } catch {
    return null;
  }
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return null;
  try {
    process.kill(pid, 0); // asks only whether it is there
    return pid;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM" ? pid : null;
  }
}

class DemoDatabase implements DemoDb {
  private tail: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    readonly dataDir: string,
    private readonly pg: PGlite,
  ) {}

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(() => {
      if (this.closed) throw new Error("[demo] database is closed");
      return fn();
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  query<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    return this.exclusive(async () => (await this.pg.query<T>(sql, [...params])).rows);
  }

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.exclusive(() => this.pg.transaction(fn));
  }

  close(): Promise<void> {
    return this.exclusive(async () => {
      this.closed = true;
      await this.pg.close();
      rmSync(path.join(this.dataDir, OWNER_FILE), { force: true });
    });
  }
}

interface RegistryEntry {
  db: Promise<DemoDb>;
  /** Project whose SQL files are watched; null when the scripts were supplied by the caller. */
  projectRoot: string | null;
  /** Hash of the scripts the database was built from. */
  hash: string;
  /** Cheap mtime/size signature of the SQL files, to avoid re-hashing on every request. */
  signature: string;
  checkedAt: number;
}

type Registry = Map<string, RegistryEntry>;
const REGISTRY_KEY = Symbol.for("fruterias.demo.db.registry.v2");

function registry(): Registry {
  const store = globalThis as unknown as Record<symbol, Registry | undefined>;
  let reg = store[REGISTRY_KEY];
  if (!reg) {
    reg = new Map();
    store[REGISTRY_KEY] = reg;
  }
  return reg;
}

/** schemaScripts() (stubs, then every migration by name) followed by the seed, read from disk now. */
export function readProjectScripts(projectRoot: string): SqlScript[] {
  const scripts = schemaScripts(projectRoot);
  if (existsSync(path.join(projectRoot, SEED_FILE))) scripts.push(readScript(projectRoot, SEED_FILE));
  return scripts;
}

/** What a database of `options` is built from: the project's scripts, or the stubs plus the caller's fixture. */
function bootstrapScripts(options: DemoDbOptions): SqlScript[] {
  if (!options.scripts) return readProjectScripts(options.projectRoot);
  return [readScript(options.projectRoot, STUBS_FILE), ...options.scripts()];
}

/** sha256 over every script (name + content), in order. */
export function schemaHash(scripts: readonly SqlScript[]): string {
  const h = createHash("sha256");
  for (const s of scripts) h.update("\u0000").update(s.name).update("\u0000").update(s.sql);
  return h.digest("hex");
}

/** The project's SQL files, relative to its root. No migrations folder: readProjectScripts reports it. */
function watchedFiles(projectRoot: string): string[] {
  const migrations = existsSync(path.join(projectRoot, MIGRATIONS_DIR)) ? migrationFiles(projectRoot) : [];
  return [STUBS_FILE, ...migrations, SEED_FILE];
}

function sourceSignature(projectRoot: string): string {
  return watchedFiles(projectRoot)
    .map((file) => path.join(projectRoot, file))
    .map((p) => {
      try {
        const s = statSync(p);
        return `${p}:${s.size}:${s.mtimeMs}`;
      } catch {
        return `${p}:missing`;
      }
    })
    .join("|");
}

function readStoredHash(file: string): string | null {
  try {
    const value = readFileSync(file, "utf8").trim();
    return /^[0-9a-f]{64}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function createDatabase(dataDir: string, scripts: readonly SqlScript[], hash: string): Promise<DemoDb> {
  const other = otherOwner(dataDir);
  if (other !== null) {
    throw new DemoBootstrapError(`[demo] ${dataDir} is open in process ${other}. Stop it, or give this server another DEMO_DATA_DIR. (No such server? Delete ${OWNER_FILE} in that folder.)`);
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const pgdata = path.join(dataDir, "pgdata");
  const hashFile = path.join(dataDir, SCHEMA_HASH_FILE);
  const reusable = readStoredHash(hashFile) === hash && existsSync(path.join(pgdata, "PG_VERSION"));
  const hadPrevious = existsSync(pgdata) || existsSync(hashFile);

  if (!reusable) {
    // Hash first: a half-built directory must never look valid.
    rmSync(hashFile, { force: true });
    rmSync(path.join(dataDir, "pgdata.json"), { force: true }); // marker of earlier demo builds
    rmSync(pgdata, { recursive: true, force: true });
    // Uploaded objects belong to rows of the old database.
    rmSync(path.join(dataDir, "storage"), { recursive: true, force: true });
  }
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(path.join(dataDir, OWNER_FILE), String(process.pid));

  const pg = await PGlite.create({ dataDir: pgdata });
  if (!reusable) {
    try {
      for (const script of scripts) {
        try {
          await pg.exec(script.sql);
        } catch (err) {
          throw new DemoBootstrapError(`[demo] failed to apply ${script.name}: ${errorMessage(err)}`);
        }
      }
      writeFileSync(hashFile, `${hash}\n`);
    } catch (err) {
      await pg.close().catch(() => undefined);
      rmSync(pgdata, { recursive: true, force: true });
      throw err;
    }
    log.info(hadPrevious ? "demo.db_rebuilt" : "demo.db_created", { sql_files: scripts.length });
  }
  // PostgREST on Supabase serializes timestamps in UTC.
  await pg.exec("set time zone 'UTC'");
  return new DemoDatabase(dataDir, pg);
}

/**
 * Registers a new database for `dataDir`, chained after the previous instance (if any) has
 * closed, so two PGlite instances never touch the same directory. Synchronous on purpose:
 * concurrent requests all see the new entry.
 */
function startDatabase(options: DemoDbOptions): Promise<DemoDb> {
  const dataDir = path.resolve(options.dataDir);
  const reg = registry();
  const previous = reg.get(dataDir);
  const watched = options.scripts ? null : options.projectRoot;
  const signature = watched ? sourceSignature(watched) : "";

  // Always close the previous instance, even when the new scripts cannot be read.
  const closing = previous ? previous.db.then((db) => db.close()).catch(() => undefined) : Promise.resolve();
  let created: Promise<DemoDb>;
  let hash = "";
  try {
    const scripts = bootstrapScripts(options);
    hash = schemaHash(scripts);
    created = closing.then(() => createDatabase(dataDir, scripts, hash));
  } catch (err) {
    const failure = err instanceof Error ? err : new DemoBootstrapError(errorMessage(err));
    created = closing.then(() => Promise.reject(failure));
  }

  const entry: RegistryEntry = { db: created, projectRoot: watched, hash, signature, checkedAt: Date.now() };
  reg.set(dataDir, entry);
  created.catch(() => {
    // Let the next request retry (e.g. after the migration file was fixed).
    if (reg.get(dataDir) === entry) reg.delete(dataDir);
  });
  return created;
}

/** Opens (or returns the already-open) database for `options.dataDir`. First caller's options win. */
export function openDemoDb(options: DemoDbOptions): Promise<DemoDb> {
  const existing = registry().get(path.resolve(options.dataDir));
  return existing ? existing.db : startDatabase(options);
}

/**
 * Like openDemoDb, but first checks (at most once a second) whether the project's SQL files
 * changed since the database was built; if so the database is rebuilt in place.
 */
export function openProjectDb(dataDir: string, projectRoot: string): Promise<DemoDb> {
  const key = path.resolve(dataDir);
  const entry = registry().get(key);
  if (entry && entry.projectRoot !== null && Date.now() - entry.checkedAt >= LIVE_CHECK_INTERVAL_MS) {
    entry.checkedAt = Date.now();
    const signature = sourceSignature(entry.projectRoot);
    if (signature !== entry.signature) {
      entry.signature = signature;
      let hash: string | null = null;
      try {
        hash = schemaHash(readProjectScripts(entry.projectRoot));
      } catch {
        hash = null; // e.g. a migration file is mid-rename: rebuild and let the error surface
      }
      if (hash !== entry.hash) return startDatabase({ dataDir: key, projectRoot: entry.projectRoot });
    }
  }
  return entry ? entry.db : startDatabase({ dataDir: key, projectRoot });
}

/** The demo database configured by DEMO_DATA_DIR (default `<cwd>/.demo`). */
export function getDemoDb(): Promise<DemoDb> {
  return openProjectDb(demoDataDir(), demoProjectRoot());
}

/** Closes and forgets the database of `dataDir` (tests, demo reset). */
export async function closeDemoDb(dataDir: string): Promise<void> {
  const key = path.resolve(dataDir);
  const reg = registry();
  const entry = reg.get(key);
  if (!entry) return;
  reg.delete(key);
  try {
    const db = await entry.db;
    await db.close();
  } catch {
    // Opening failed: nothing to close.
  }
}
