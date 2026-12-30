import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, type MockInstance, vi } from "vitest";
import { closeDemoDb, DemoBootstrapError, openProjectDb, OWNER_FILE, readProjectScripts, SCHEMA_HASH_FILE } from "@/lib/demo/db";
import { ROOT } from "./helpers";

/** Bootstrap, persistence and the schema-hash rebuild, on a throwaway project root. */

// The one file that builds real databases on disk (about 1,000 files each): 3 to 6 s per test, but
// 100 s was measured on a laptop with every core busy. The limit is for a hang, not for speed.
vi.setConfig({ testTimeout: 240_000 });

let root: string;
let dataDir: string;
const migrationsDir = () => path.join(root, "supabase", "migrations");

function writeMigration(name: string, sql: string) {
  writeFileSync(path.join(migrationsDir(), name), sql);
}

async function tableNames(): Promise<string[]> {
  const db = await openProjectDb(dataDir, root);
  const rows = await db.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public' order by 1");
  return rows.map((r) => r.name);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** db.ts reports a build or rebuild with log.info (src/lib/log.ts), i.e. one JSON line on console.info. */
const spyInfo = () => vi.spyOn(console, "info").mockImplementation(() => undefined);

function loggedEvents(info: MockInstance<typeof console.info>): string[] {
  return info.mock.calls.map((args) => String(JSON.parse(String(args[0])).event));
}

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "fruterias-demo-root-"));
  dataDir = path.join(root, ".demo");
  mkdirSync(migrationsDir(), { recursive: true });
  copyFileSync(path.join(ROOT, "supabase", "local-stubs.sql"), path.join(root, "supabase", "local-stubs.sql"));
  writeMigration("20260101000000_a.sql", "create table public.a (id int primary key, note text);");
  writeFileSync(path.join(root, "supabase", "seed.sql"), "insert into public.a values (1, 'seed');");
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDemoDb(dataDir);
  rmSync(root, { recursive: true, force: true });
});

describe("demo database bootstrap", () => {
  it("applies the Supabase stubs, every migration sorted by name, then the seed", () => {
    writeMigration("20260101000100_b.sql", "create table public.b (id int primary key references public.a (id));");
    const names = readProjectScripts(root).map((s) => s.name);
    expect(names).toEqual([
      "supabase/local-stubs.sql",
      "supabase/migrations/20260101000000_a.sql",
      "supabase/migrations/20260101000100_b.sql",
      "supabase/seed.sql",
    ]);
  });

  it("refuses a folder that another running process has open, without touching it, and takes over one that was left behind", async () => {
    const other = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" });
    const folder = path.join(root, ".demo-taken");
    mkdirSync(path.join(folder, "pgdata"), { recursive: true });
    writeFileSync(path.join(folder, "pgdata", "theirs"), "");
    writeFileSync(path.join(folder, OWNER_FILE), String(other.pid));
    try {
      await expect(openProjectDb(folder, root)).rejects.toThrow(`is open in process ${other.pid}`);
      expect(existsSync(path.join(folder, "pgdata", "theirs"))).toBe(true);
    } finally {
      other.kill();
      await once(other, "exit");
    }
    spyInfo();
    await openProjectDb(folder, root);
    expect(readFileSync(path.join(folder, OWNER_FILE), "utf8")).toBe(String(process.pid));
    await closeDemoDb(folder);
    expect(existsSync(path.join(folder, OWNER_FILE))).toBe(false);
  });

  it("builds the database and records the schema hash", async () => {
    const info = spyInfo();
    expect(await tableNames()).toEqual(["a", "b"]);
    expect(readFileSync(path.join(dataDir, SCHEMA_HASH_FILE), "utf8").trim()).toMatch(/^[0-9a-f]{64}$/);
    expect(info).toHaveBeenCalledTimes(1);
    // stubs + 2 migrations + seed
    expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({ level: "info", event: "demo.db_created", sql_files: 4 });
  });

  it("reuses the persisted database across restarts while the SQL is unchanged", async () => {
    const db = await openProjectDb(dataDir, root);
    await db.query("insert into public.a values (2, 'kept')");
    await closeDemoDb(dataDir);

    const info = spyInfo();
    const reopened = await openProjectDb(dataDir, root);
    const rows = await reopened.query<{ id: number }>("select id from public.a order by id");
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
    expect(info).not.toHaveBeenCalled();
  });

  it("rebuilds (wiping pgdata and storage) when a migration changes while running", async () => {
    mkdirSync(path.join(dataDir, "storage", "product-images"), { recursive: true });
    writeFileSync(path.join(dataDir, "storage", "product-images", "old.png"), "x");
    const before = readFileSync(path.join(dataDir, SCHEMA_HASH_FILE), "utf8");

    writeMigration("20260101000200_c.sql", "create table public.c (id int primary key);");
    await sleep(1100); // the live check runs at most once a second
    const info = spyInfo();
    expect(await tableNames()).toEqual(["a", "b", "c"]);
    expect(loggedEvents(info)).toEqual(["demo.db_rebuilt"]);
    expect(existsSync(path.join(dataDir, "storage"))).toBe(false);
    expect(readFileSync(path.join(dataDir, SCHEMA_HASH_FILE), "utf8")).not.toBe(before);

    const db = await openProjectDb(dataDir, root);
    const rows = await db.query<{ id: number }>("select id from public.a order by id");
    expect(rows.map((r) => r.id)).toEqual([1]); // data written before the rebuild is gone
  });

  it("rebuilds on startup when the seed changed while stopped", async () => {
    await closeDemoDb(dataDir);
    writeFileSync(path.join(root, "supabase", "seed.sql"), "insert into public.a values (1, 'seed'), (3, 'new seed');");
    const info = spyInfo();
    const db = await openProjectDb(dataDir, root);
    const rows = await db.query<{ id: number }>("select id from public.a order by id");
    expect(rows.map((r) => r.id)).toEqual([1, 3]);
    expect(loggedEvents(info)).toEqual(["demo.db_rebuilt"]);
  });

  it("rebuilds when the Supabase stubs change (they are part of the schema hash)", async () => {
    await closeDemoDb(dataDir);
    const stubs = path.join(root, "supabase", "local-stubs.sql");
    writeFileSync(stubs, `${readFileSync(stubs, "utf8")}\ncreate schema if not exists extra_stub;\n`);
    const info = spyInfo();
    const db = await openProjectDb(dataDir, root);
    expect(await db.query<{ name: string }>("select nspname as name from pg_namespace where nspname = 'extra_stub'")).toEqual([{ name: "extra_stub" }]);
    expect(loggedEvents(info)).toEqual(["demo.db_rebuilt"]);
  });

  it("names the failing file and recovers once it is fixed", async () => {
    writeMigration("20260101000300_broken.sql", "create table public.broken (id int primary key;");
    await sleep(1100);
    spyInfo();
    const failure = await openProjectDb(dataDir, root).then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(DemoBootstrapError);
    expect(String(failure instanceof Error ? failure.message : "")).toContain("20260101000300_broken.sql");
    expect(existsSync(path.join(dataDir, SCHEMA_HASH_FILE))).toBe(false);

    writeMigration("20260101000300_broken.sql", "create table public.broken (id int primary key);");
    expect(await tableNames()).toEqual(["a", "b", "broken", "c"]);
  });
});
