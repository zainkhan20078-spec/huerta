#!/usr/bin/env node
/**
 * First half of `npm run build`. Does nothing for a real shop.
 *
 * With PUBLIC_DEMO=1 (docs/PUBLIC_DEMO.md) it makes `.public-demo/`:
 *   shop.tar.gz         an in-process Postgres (PGlite) data folder: the real migrations plus the
 *                       invented shop of supabase/demo/catalogue.sql
 *   first-screens.json  the rows behind the launcher and the PIN screen, so that they need not
 *                       wait for that database to open
 *   days/               the shop as it stands on each of the coming mornings (scripts/lib/demo-images.mjs)
 *   secret              random, new for every build: signs the demo's cookies
 * next.config.ts packs them all but the secret into the server functions, and writes that into the code.
 *
 * It stops the build, so nothing is deployed and the version that is live stays live, when the
 * flag is unclear, when a demo project holds a real shop's variables, and on Vercel when a real
 * shop has one of the demo's published PINs.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import nextEnv from "@next/env";
import { isDemoBuild, PUBLISHED_PINS } from "../src/lib/public-demo/flag.mjs";
import { SHOP_VARIABLES } from "../src/lib/public-demo/shop-variables.mjs";
import { readScript, schemaScripts } from "./lib/schema.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEMO_BUILD_DIR = path.join(ROOT, ".public-demo");
const IMAGES_DIR = path.join(ROOT, "public/demo/products");

/**
 * "shop", "demo", or the reason to stop the build.
 * @param {Record<string, string | undefined>} env
 * @returns {{ kind: "shop" } | { kind: "demo" } | { kind: "refused"; message: string }}
 */
export function decideBuild(env) {
  let demo;
  try {
    demo = isDemoBuild(env);
  } catch (err) {
    return { kind: "refused", message: /** @type {Error} */ (err).message };
  }
  if (!demo) {
    // A developer's own computer may build with any PIN; src/lib/env.ts refuses them when a real shop starts.
    const published = env.VERCEL ? ["OWNER_PIN", "STAFF_PIN"].filter((name) => PUBLISHED_PINS.includes((env[name] ?? "").trim())) : [];
    if (published.length === 0) return { kind: "shop" };
    return {
      kind: "refused",
      message:
        `${published.join(" and ")} ${published.length === 1 ? "has a PIN" : "have PINs"} that the public demo's guide prints, so anybody can know ${published.length === 1 ? "it" : "them"}.\n` +
        "Choose another PIN in this project's Environment Variables, deploy again, and tell the staff. The version that is live goes on working.",
    };
  }
  const present = SHOP_VARIABLES.filter((name) => env[name]?.trim());
  if (present.length === 0) return { kind: "demo" };
  return {
    kind: "refused",
    message:
      `PUBLIC_DEMO=1 is set in a project that also has ${present.join(", ")}.\n` +
      "If this is the real shop: delete PUBLIC_DEMO from this project. Nothing was deployed; the shop keeps working.\n" +
      "If this is the demo: delete those variables. The demo needs PUBLIC_DEMO and nothing else.",
  };
}

/** File names (without .webp) of the product pictures: lower case, no accents, hyphens for spaces. */
function imageSlugs() {
  return existsSync(IMAGES_DIR) ? readdirSync(IMAGES_DIR).flatMap((file) => (file.endsWith(".webp") ? [file.slice(0, -".webp".length)] : [])) : [];
}

/** What src/app/page.tsx and src/app/login/page.tsx read, by "table?columns" (src/lib/public-demo/client.ts). */
const FIRST_SCREENS = {
  "shops?id,name": "select id, name from public.shops order by id",
  "feature_settings?key,shop_id,enabled,baseline": "select key, shop_id, enabled, baseline from public.feature_settings",
};

/** The invented shop as a PGlite data folder (tar), and the rows of the first screens. */
export async function buildShop(root = ROOT, images = imageSlugs()) {
  const { PGlite } = await import("@electric-sql/pglite");
  // The folder is copied into memory on every cold start: keep its write-ahead log small.
  const pg = await PGlite.create({
    initDbStartParams: ["--wal-segsize=1"],
    postgresqlconf: ["min_wal_size = 2MB", "wal_level = minimal", "max_wal_senders = 0", "full_page_writes = off", "synchronous_commit = off", "shared_buffers = 32MB"],
  });
  try {
    await pg.exec("set time zone 'UTC'");
    for (const script of [readScript(root, "supabase/demo/clock.sql"), ...schemaScripts(root)]) await pg.exec(script.sql);
    await pg.exec("select set_config('demo.seed', 'catalogue', false)");
    await pg.exec(readScript(root, "supabase/demo/catalogue.sql").sql);
    await pg.query(
      `update public.products p set image_url = '/demo/products/' || x.slug || '.webp'
         from (select id, trim(both '-' from regexp_replace(translate(lower(name), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', '-', 'g')) as slug from public.products) x
        where x.id = p.id and x.slug = any ($1)`,
      [images],
    );
    // Never connected to: about half of the folder.
    await pg.exec("update pg_database set datistemplate = false where datname <> current_database()");
    for (const name of ["template0", "template1"]) await pg.exec(`drop database ${name}`);
    /** @type {Record<string, unknown[]>} */
    const firstScreens = {};
    for (const [query, sql] of Object.entries(FIRST_SCREENS)) firstScreens[query] = (await pg.query(sql)).rows;
    await pg.exec("vacuum full");
    await pg.exec("analyze");
    return { folder: Buffer.from(await (await pg.dumpDataDir("none")).arrayBuffer()), firstScreens };
  } finally {
    await pg.close();
  }
}

async function main() {
  // The variables as `next build` will see them (.env.local included).
  nextEnv.loadEnvConfig(ROOT);
  const decision = decideBuild(process.env);
  if (decision.kind === "shop") return;
  if (decision.kind === "refused") {
    console.error(`\nThe build was stopped on purpose.\n${decision.message}\n`);
    process.exit(1);
  }
  const startedAt = Date.now();
  const { folder, firstScreens } = await buildShop();
  const packed = gzipSync(folder, { level: 9 });
  mkdirSync(DEMO_BUILD_DIR, { recursive: true });
  writeFileSync(path.join(DEMO_BUILD_DIR, "shop.tar.gz"), packed);
  writeFileSync(path.join(DEMO_BUILD_DIR, "first-screens.json"), JSON.stringify(firstScreens));
  writeFileSync(path.join(DEMO_BUILD_DIR, "secret"), randomBytes(48).toString("base64url"));
  const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
  console.log(`[public demo] shop built in ${((Date.now() - startedAt) / 1000).toFixed(1)} s (${mb(folder.length)} MB, ${mb(packed.length)} MB packed)`);
  const imagesAt = Date.now();
  // Only here: a shop's build does not so much as read the demo's code.
  const { buildImages } = await import("./lib/demo-images.mjs");
  const { days, bytes } = await buildImages(folder, path.join(DEMO_BUILD_DIR, "days"));
  console.log(`[public demo] ${days.length} days made ready, ${days[0]} to ${days.at(-1)}, in ${((Date.now() - imagesAt) / 1000).toFixed(0)} s (${mb(bytes)} MB)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
  process.exit(0);
}
