import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { schemaScripts } from "../../scripts/lib/schema.mjs";
import { createTestDb, readSql, ROOT, setupTestDb, SQL_FILES } from "./helpers";

/** The storage of the feature switches: who may touch it, and what the one write does. */

const db = setupTestDb({ seed: true });

/** Runs `sql` as an API role, in a transaction that is rolled back. */
async function as(role: "anon" | "authenticated" | "service_role", sql: string): Promise<unknown[]> {
  return db().transaction(async (tx) => {
    await tx.query(`set local role ${role}`);
    const result = await tx.query(sql);
    await tx.rollback();
    return result.rows;
  });
}

async function one<T>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db().query<T>(sql, params)).rows[0];
}

interface State {
  revision: number;
  overrides: Array<{ key: string; shop_id: number | null; enabled: boolean; baseline?: boolean }>;
}

/** The owner's choices: the rows without the installation's defaults. */
const chosen = (state: State) => state.overrides.filter((o) => !o.baseline);

async function write(changes: unknown, revision: number): Promise<State> {
  return (await one<{ state: State }>("select public.set_feature_settings($1::jsonb, $2, 'owner', 'abc12345') as state", [JSON.stringify(changes), revision])).state;
}

const revision = async () => (await one<{ s: State }>("select public.feature_settings_snapshot() as s")).s.revision;

const RPCS = [
  "select public.feature_settings_snapshot(5)",
  `select public.set_feature_settings('[{"key":"waste","shop_id":1,"enabled":false}]'::jsonb, 0, 'x')`,
  "select public.till_snapshot()",
];

const WRITES = [
  "insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('waste', 1, false, 'x')",
  "update public.feature_settings set enabled = true",
  "delete from public.feature_settings",
  "truncate public.feature_settings",
  "insert into public.feature_setting_changes (key, changed_by) values ('waste', 'x')",
  "update public.feature_setting_changes set changed_by = 'nobody'",
  "delete from public.feature_setting_changes",
];

describe("who may touch the switches", () => {
  it.each(["anon", "authenticated"] as const)("%s can neither read, write nor call anything", async (role) => {
    for (const sql of ["select * from public.feature_settings", "select * from public.feature_setting_changes", ...WRITES, ...RPCS]) {
      await expect(as(role, sql), sql).rejects.toThrow(/permission denied/);
    }
  });

  it("the server reads and calls the RPCs but cannot write the tables, nor rewrite the history", async () => {
    await expect(as("service_role", "select * from public.feature_settings")).resolves.toBeDefined();
    for (const sql of RPCS) await expect(as("service_role", sql), sql).resolves.toHaveLength(1);
    for (const sql of WRITES) await expect(as("service_role", sql), sql).rejects.toThrow(/permission denied/);
  });
});

describe("set_feature_settings", () => {
  it("stores overrides, records each real change and counts them as the revision", async () => {
    const start = await revision();
    const state = await write(
      [
        { key: "waste", shop_id: 1, enabled: false },
        { key: "offers", shop_id: null, enabled: false },
        // Already at the default: nothing to record.
        { key: "manual_items", shop_id: null, enabled: null },
      ],
      start,
    );
    // The revision only grows (ids may have gaps): it is compared, never counted.
    expect(state.revision).toBeGreaterThan(start);
    expect((await one<{ n: number }>("select count(*)::int as n from public.feature_setting_changes where id > $1", [start])).n).toBe(2);
    expect(chosen(state)).toEqual([
      { key: "offers", shop_id: null, enabled: false },
      { key: "waste", shop_id: 1, enabled: false },
    ]);

    const back = await write([{ key: "waste", shop_id: 1, enabled: null }], state.revision);
    expect(chosen(back)).toEqual([{ key: "offers", shop_id: null, enabled: false }]);
    const history = (await one<{ s: { changes: Array<Record<string, unknown>> } }>("select public.feature_settings_snapshot(2) as s")).s.changes;
    expect(history).toMatchObject([
      { key: "waste", shop_id: 1, old_enabled: false, new_enabled: null, changed_by: "owner", changed_from: "abc12345" },
      { key: "offers", shop_id: null, old_enabled: null, new_enabled: false },
    ]);
    expect(typeof history[0].changed_at).toBe("string");
  });

  it("writes nothing at all when the revision is stale or any change is invalid", async () => {
    const now = await revision();
    const before = (await db().query("select * from public.feature_settings order by key")).rows;
    await expect(write([{ key: "waste", shop_id: 2, enabled: false }], now - 1)).rejects.toThrow("SETTINGS_CONFLICT");
    for (const bad of [
      { key: "waste", shop_id: 9, enabled: false },
      { key: "Not a key", shop_id: null, enabled: false },
      { key: "waste", shop_id: 1 },
      { key: "waste", shop_id: 1, enabled: "false" },
    ]) {
      await expect(write([{ key: "offers", shop_id: null, enabled: true }, bad], now), JSON.stringify(bad)).rejects.toThrow();
    }
    await expect(write([{ key: "waste", shop_id: 1, enabled: true }, { key: "waste", shop_id: 1, enabled: false }], now)).rejects.toThrow("INVALID_PAYLOAD");
    expect((await db().query("select * from public.feature_settings order by key")).rows).toEqual(before);
    expect(await revision()).toBe(now);
  });

  it("keeps a key the app does not know", async () => {
    const state = await write([{ key: "from_a_newer_version", shop_id: null, enabled: false }], await revision());
    expect(state.overrides).toContainEqual({ key: "from_a_newer_version", shop_id: null, enabled: false });
  });
});

describe("the installation's default for the tills", () => {
  const FEATURES = "supabase/migrations/20261228200000_feature_switches.sql";
  const tills = async (database: PGlite) =>
    (await database.query<{ shop_id: number; enabled: boolean }>("select shop_id, enabled from public.feature_settings where key = 'till' and baseline order by shop_id")).rows;
  const each = (enabled: boolean) => [1, 2, 3].map((shop_id) => ({ shop_id, enabled }));

  it("is off in a new installation", async () => {
    const database = await createTestDb();
    try {
      expect(await tills(database)).toEqual(each(false));
    } finally {
      await database.close();
    }
  });

  it("is on where there were already sales, and is decided only once", async () => {
    const database = await PGlite.create();
    try {
      for (const script of schemaScripts(ROOT)) if (script.name < FEATURES) await database.exec(script.sql);
      await database.exec(readSql(SQL_FILES.seed));
      await database.exec(readSql(FEATURES));
      expect(await tills(database)).toEqual(each(true));

      // The owner switches one off and the migration runs again: nothing is added or undone.
      await database.query(`select public.set_feature_settings('[{"key":"till","shop_id":1,"enabled":false}]'::jsonb, 0, 'owner')`);
      await database.exec(readSql(FEATURES));
      expect(await tills(database)).toEqual(each(true));
      expect((await database.query("select enabled from public.feature_settings where key = 'till' and not baseline")).rows).toEqual([{ enabled: false }]);
    } finally {
      await database.close();
    }
  });
});

describe("till_snapshot", () => {
  it("is the stock snapshot plus the switches", async () => {
    const row = await one<{ till: Record<string, unknown>; stock: Record<string, unknown> }>("select public.till_snapshot() as till, public.inventory_snapshot() as stock");
    const { features, ...rest } = row.till;
    expect(rest).toEqual(row.stock);
    expect(features).toMatchObject({ revision: await revision() });
  });

  it("still returns the stock when the switches cannot be read", async () => {
    await db().transaction(async (tx) => {
      await tx.query("alter table public.feature_settings rename to feature_settings_broken");
      const { till } = (await tx.query<{ till: { rows: unknown[]; features: unknown } }>("select public.till_snapshot() as till")).rows[0];
      expect(till.rows.length).toBeGreaterThan(0);
      expect(till.features).toBeNull();
      await tx.rollback();
    });
  });
});
