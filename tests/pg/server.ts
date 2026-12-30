import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { schemaScripts } from "../../scripts/lib/schema.mjs";

/**
 * A real PostgreSQL server for the tests that need two connections at once; PGlite, which runs
 * every other SQL test, has only one. CI starts PostgreSQL 15, the version Supabase runs
 * (.github/workflows/ci.yml, job "locking").
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres npm run test:pg
 *
 * Each test file creates its own database there and drops it afterwards. Without the variable
 * these tests are skipped and say so; with REQUIRE_TEST_DATABASE=1 (CI) that is a failure.
 */

const URL_VARIABLE = "TEST_DATABASE_URL";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]", "postgres"];

/** Why the tests cannot run, or null. */
async function problem(): Promise<string | null> {
  const url = process.env[URL_VARIABLE];
  if (!url) return `${URL_VARIABLE} is not set`;
  // These tests create and drop databases: never on a server that could be somebody's.
  if (!LOCAL_HOSTS.includes(new URL(url).hostname)) return `${URL_VARIABLE} must point at this machine`;
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
  try {
    await client.connect();
    const version = Number((await client.query<{ v: string }>("select current_setting('server_version_num') as v")).rows[0].v);
    return version >= 150_000 ? null : `the server is too old (${version})`;
  } catch (err) {
    // A refused connection has a code and no message.
    return `no server answers (${(err as { code?: string }).code ?? (err instanceof Error ? err.message : String(err))})`;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** True when these tests can run. Otherwise says why they are skipped, or fails where they must run. */
export async function serverAvailable(): Promise<boolean> {
  const reason = await problem();
  if (reason === null) return true;
  const message = `Locking tests SKIPPED: ${reason}. They need a PostgreSQL server: see tests/pg/server.ts. CI runs them.`;
  if (process.env.REQUIRE_TEST_DATABASE === "1") throw new Error(message);
  // Not console: Vitest does not show what a skipped file logs.
  process.stderr.write(`\n${message}\n\n`);
  return false;
}

/** One connection, as one request of the app would be. */
export class Session {
  private constructor(
    private readonly client: pg.Client,
    private readonly watcher: pg.Client,
    private readonly pid: number,
  ) {}

  static async open(url: string, watcher: pg.Client): Promise<Session> {
    const client = new pg.Client({ connectionString: url });
    // A connection that dies while idle must fail the test that uses it, not the process.
    client.on("error", () => undefined);
    await client.connect();
    const { rows } = await client.query<{ pid: number }>("select pg_backend_pid() as pid");
    return new Session(client, watcher, rows[0].pid);
  }

  query = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) => this.client.query<T>(sql, params);
  begin = () => this.query("begin");
  commit = () => this.query("commit");
  rollback = () => this.query("rollback");
  close = () => this.client.end();

  /** Resolves when this connection is waiting for a lock; throws when it is not after 5 s. */
  async waits(): Promise<void> {
    for (let i = 0; i < 250; i += 1) {
      const { rows } = await this.watcher.query<{ waiting: boolean }>("select coalesce(wait_event_type = 'Lock', false) as waiting from pg_stat_activity where pid = $1", [this.pid]);
      if (rows[0]?.waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("expected this connection to wait for a lock");
  }
}

export interface TestServer {
  /** For setting up and for looking at the result. */
  db: Session;
  open(): Promise<Session>;
  /** For a connection of a test's own. */
  url: string;
  drop(): Promise<void>;
}

/** Any number: nothing else takes advisory locks in that database. */
const ROLES_LOCK = 4_902_001;

/** A new database with every migration, as `supabase db push` leaves it. */
export async function createServerDb(): Promise<TestServer> {
  const base = process.env[URL_VARIABLE] ?? "";
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  const name = `huerta_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  await admin.query(`create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;

  const watcher = new pg.Client({ connectionString: url.href });
  await watcher.connect();
  const sessions: Session[] = [];
  const open = async () => {
    const session = await Session.open(url.href, watcher);
    sessions.push(session);
    return session;
  };
  const db = await open();
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const [stubs, ...migrations] = schemaScripts(root);
  // The stubs create the API roles where there are none, and roles belong to the whole server: two files that set up at
  // once on a new one both saw none and both created them. An advisory lock holds within one database only, so every
  // file takes it in the one the variable names.
  await admin.query("select pg_advisory_lock($1)", [ROLES_LOCK]);
  try {
    await db.query(stubs.sql);
  } finally {
    await admin.query("select pg_advisory_unlock($1)", [ROLES_LOCK]);
  }
  // One file per call, so per transaction: a new enum value cannot be used in the one that adds it.
  for (const script of migrations) await db.query(script.sql);
  return {
    db,
    open,
    url: url.href,
    async drop() {
      await Promise.allSettled([...sessions.map((s) => s.close()), watcher.end()]);
      await admin.query(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}
