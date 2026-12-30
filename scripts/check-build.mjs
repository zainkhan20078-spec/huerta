#!/usr/bin/env node
/**
 * What did `npm run build` pack? Reads the finished build in .next and fails when
 *   shop  anything of the public demo is in it: PGlite, the invented shop, the demo's code or PINs,
 *         or a question about PUBLIC_DEMO. The build has decided it: setting it later does nothing.
 *         Also when the function that opens crate photos lacks a part of the picture library
 *   demo  a server function lacks the invented shop or PGlite, the build has a client for a real
 *         database, or the secret that signs the demo's cookies is in a file the browser gets
 *
 *   node scripts/check-build.mjs shop|demo      (CI, .github/workflows/ci.yml)
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const [kind] = process.argv.slice(2);
if (kind !== "shop" && kind !== "demo") {
  console.error("Usage: node scripts/check-build.mjs shop|demo");
  process.exit(2);
}

const NEXT = path.resolve(".next");
const files = (/** @type {string} */ folder, /** @type {string} */ ending) =>
  readdirSync(path.join(NEXT, folder), { recursive: true, encoding: "utf8", withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith(ending))
    .map((file) => path.join(file.parentPath, file.name));
const containing = (/** @type {string[]} */ list, /** @type {string} */ text) => list.filter((file) => readFileSync(file, "utf8").includes(text)).map((file) => path.relative(NEXT, file));

const code = [...files("server", ".js"), ...files("static", ".js")];
/** Every page and route with the files its function gets. The proxy reads no database. */
const functions = files("server/app", ".nft.json").map((trace) => ({
  route: path.relative(path.join(NEXT, "server/app"), trace).replaceAll("\\", "/"),
  files: /** @type {string[]} */ (JSON.parse(readFileSync(trace, "utf8")).files),
}));

/** @type {string[]} */
const problems = [];
if (functions.length < 15) problems.push(`only ${functions.length} functions found: did the build output move?`);

/** One text of each demo module: client.ts, visitor.ts, engine.ts, lockdown.ts, entrance.ts, DemoShell.tsx, the invented invoices of src/lib/demo, and ErrorScreen.tsx. */
const DEMO_MARKS = ["demo.invalid", "demo_changes_1", "huerta.public-demo.shop", "public_demo.started", "/demo/entrance/", "Opening the demo shop", "GRANADA MOLLAR", "The demo is very busy", "/demo/link-preview"];
/** In config.ts beside the published PINs, and wherever the code would ask for the flag when it runs. */
const FLAG = "PUBLIC_DEMO";
/** Sent by the only client for a real database (src/lib/supabase/server.ts). */
const REAL_CLIENT_MARK = "fruterias-server";

if (kind === "shop") {
  for (const { route, files: packed } of functions) {
    const demo = packed.filter((file) => file.includes("node_modules/@electric-sql/pglite/") || file.includes("/.public-demo/"));
    if (demo.length > 0) problems.push(`${route} packs ${demo[0]}`);
  }
  for (const mark of [...DEMO_MARKS, FLAG]) for (const file of containing(code, mark)) problems.push(`${file} has the demo's code ("${mark}")`);
  if (containing(code, REAL_CLIENT_MARK).length === 0) problems.push(`no client for the database ("${REAL_CLIENT_MARK}")`);
  const photos = functions.find(({ route }) => route.startsWith("api/ai/analyze-crate-photo/"));
  const library = readdirSync("node_modules/@img")
    .filter((name) => name.startsWith("sharp-"))
    .flatMap((name) => readdirSync(`node_modules/@img/${name}/lib`, { recursive: true, encoding: "utf8", withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((file) => path.join(file.parentPath, file.name).replaceAll("\\", "/"));
  if (library.length === 0) problems.push("no picture library (node_modules/@img/sharp-…) is installed");
  for (const part of library) if (!photos?.files.some((file) => file.endsWith(part))) problems.push(`the function for crate photos lacks ${part}`);
} else {
  for (const { route, files: packed } of functions) {
    for (const needed of [".public-demo/shop.tar.gz", ".public-demo/first-screens.json", "pglite/dist/index.js", "pglite/dist/pglite.wasm", "pglite/dist/pglite.data"]) {
      if (!packed.some((file) => file.endsWith(needed))) problems.push(`${route} lacks ${needed}`);
    }
    const days = packed.filter((file) => file.includes(".public-demo/days/") && file.endsWith(".zst")).length;
    if (days < 30) problems.push(`${route} packs only ${days} of the demo's days`);
  }
  for (const mark of DEMO_MARKS) if (containing(code, mark).length === 0) problems.push(`no file has "${mark}": update this check`);
  for (const file of containing(code, REAL_CLIENT_MARK)) problems.push(`${file} has the client for a real database`);
  const secret = existsSync(".public-demo/secret") ? readFileSync(".public-demo/secret", "utf8") : "";
  if (secret.length < 32) problems.push(".public-demo/secret is missing");
  else for (const file of containing(files("static", ""), secret)) problems.push(`${file} gives the browser the demo's secret`);
}

if (problems.length > 0) {
  console.error(`This is not a clean ${kind} build:\n- ${problems.slice(0, 20).join("\n- ")}`);
  process.exit(1);
}
console.log(`A clean ${kind} build: ${functions.length} functions checked.`);
