import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The SQL that builds a local copy of the database, in the order Supabase would apply it:
 * the Supabase stand-ins (supabase/local-stubs.sql), then every supabase/migrations/*.sql
 * file sorted by name. The one definition used by the SQL tests (tests/sql/helpers.ts),
 * type generation (scripts/gen-db-types.mjs) and the demo backend (src/lib/demo/db.ts).
 *
 * Plain .mjs with JSDoc types so Node scripts, Vitest and the Next.js server can all import it.
 */

/** @typedef {{ name: string; sql: string }} SqlScript */

export const STUBS_FILE = "supabase/local-stubs.sql";
export const MIGRATIONS_DIR = "supabase/migrations";

/**
 * A SQL file of the project, named by its path relative to `root`.
 * @param {string} root project root
 * @param {string} relativePath e.g. "supabase/seed.sql"
 * @returns {SqlScript}
 */
export function readScript(root, relativePath) {
  return { name: relativePath, sql: readFileSync(join(root, relativePath), "utf8") };
}

/**
 * Every migration, relative to `root`, sorted by file name (the order `supabase db push` uses).
 * @param {string} root
 * @returns {string[]}
 */
export function migrationFiles(root) {
  return readdirSync(join(root, MIGRATIONS_DIR))
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => `${MIGRATIONS_DIR}/${file}`);
}

/**
 * [stubs, ...migrations sorted by name]. Throws when a file is missing or there is no migration.
 * @param {string} root
 * @returns {SqlScript[]}
 */
export function schemaScripts(root) {
  const migrations = migrationFiles(root);
  if (migrations.length === 0) throw new Error(`no migrations found in ${join(root, MIGRATIONS_DIR)}`);
  return [readScript(root, STUBS_FILE), ...migrations.map((file) => readScript(root, file))];
}
