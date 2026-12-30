#!/usr/bin/env node
/**
 * npm run demo:reset — deletes the local demo backend's data (docs/DEMO.md):
 * the PGlite database (.demo/pgdata), its schema hash and the uploaded files (.demo/storage).
 * The next request to the dev server rebuilds everything from supabase/local-stubs.sql,
 * supabase/migrations and supabase/seed.sql (scripts/lib/schema.mjs).
 *
 * Stop `npm run dev:demo` first: the running server keeps the old database open in memory.
 * Honors DEMO_DATA_DIR like the server does. Refuses to delete anything that does not look
 * like a demo data directory.
 */
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const KNOWN_ENTRIES = new Set(["pgdata", "pgdata.json", "open-by.pid", "schema.sha256", "storage"]);

const projectRoot = process.cwd();
const override = process.env.DEMO_DATA_DIR?.trim();
const dataDir = override ? path.resolve(override) : path.join(projectRoot, ".demo");

function fail(message) {
  console.error(`[demo:reset] ${message}`);
  process.exit(1);
}

if (!existsSync(dataDir)) {
  console.log(`[demo:reset] nothing to delete (${dataDir} does not exist)`);
  process.exit(0);
}
if (!statSync(dataDir).isDirectory()) fail(`${dataDir} is not a directory`);

const forbidden = [path.parse(dataDir).root, os.homedir(), projectRoot, path.dirname(projectRoot)].map((p) => path.resolve(p));
if (forbidden.includes(dataDir)) fail(`refusing to delete ${dataDir}`);

const unexpected = readdirSync(dataDir).filter((name) => !KNOWN_ENTRIES.has(name));
if (unexpected.length > 0) {
  fail(`refusing to delete ${dataDir}: it contains files the demo backend did not create (${unexpected.slice(0, 5).join(", ")})`);
}

try {
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
} catch (err) {
  fail(`could not delete ${dataDir} (${err instanceof Error ? err.message : String(err)}). Stop the dev server and try again.`);
}
console.log(`[demo:reset] deleted ${dataDir}`);
console.log("[demo:reset] restart the dev server (npm run dev:demo): the first request rebuilds the database from supabase/local-stubs.sql, supabase/migrations and supabase/seed.sql.");
