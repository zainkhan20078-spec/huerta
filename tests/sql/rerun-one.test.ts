import { describe, expect, it } from "vitest";
import { applyMigrations, createTestDb, migrationFiles, readSql, rows } from "./helpers";

/**
 * Every migration is re-runnable on its own, and doing so undoes nothing: no later migration's
 * version of a function or view is put back to an earlier one (docs/DATABASE.md).
 */

const DEFINITIONS = `
  select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name,
         pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private')
  union all
  select 'view ' || c.relname, pg_get_viewdef(c.oid)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'v' and n.nspname in ('public', 'private')
   order by 1`;

describe("re-running one migration", () => {
  it("changes no function or view", { timeout: 300_000 }, async () => {
    const db = await createTestDb();
    try {
      const definitions = async () => new Map((await rows<{ name: string; definition: string }>(db, DEFINITIONS)).map((r) => [r.name, r.definition]));
      const before = await definitions();
      const undone: string[] = [];
      for (const file of migrationFiles()) {
        await db.exec(readSql(file));
        const after = await definitions();
        for (const [name, definition] of before) if (after.get(name) !== definition) undone.push(`${file.replace("supabase/migrations/", "")}: ${name}`);
        await applyMigrations(db);
      }
      expect(undone).toEqual([]);
    } finally {
      await db.close();
    }
  });
});
