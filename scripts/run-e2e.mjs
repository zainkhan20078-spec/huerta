#!/usr/bin/env node
/**
 * `npm run test:e2e`. Some specs of "Cerrar tienda" assume a demo database nobody has used: another spec's
 * sale in Tienda 3, or its counted drawer, changes what the tablet offers. (A ticket in Tienda 3 today, as
 * day-close.spec.ts posts one, makes its recorded stock current for the day: no list then says "contado hoy".) Each of them runs in a Playwright
 * of its own, after the others have run together. With arguments, Playwright gets them and runs once.
 *
 * In CI a failed one is tried once more, as Playwright does with the others, but by itself and on an empty database: on
 * what its first try has sold and counted it would fail again for another reason.
 *
 * The database is emptied between two runs only where it is the suite's own (DEMO_DATA_DIR ending in
 * "-e2e", as in CI): a laptop's demo and its running server are left alone.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";

const ON_THEIR_OWN = ["cash-count.spec.ts", "closing-money.spec.ts", "scale-sales.spec.ts", "offline-old-price.spec.ts", "shelf-count.spec.ts", "silent-tablet.spec.ts", "silent-tablet-owner.spec.ts"];
const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const run = (args) => spawnSync(process.execPath, [cli, "test", ...args], { stdio: "inherit" }).status ?? 1;

const given = process.argv.slice(2);
if (given.length > 0) process.exit(run(given));

const others = readdirSync("e2e").filter((file) => file.endsWith(".spec.ts") && !ON_THEIR_OWN.includes(file));
const data = process.env.DEMO_DATA_DIR?.trim();
let failed = 0;
for (const [i, files] of [others, ...ON_THEIR_OWN.map((file) => [file])].entries()) {
  const empty = data?.endsWith("-e2e");
  const alone = i > 0 && empty && Boolean(process.env.CI);
  // Its own folder each, so that the traces of a run survive the next one.
  const once = (output, ...more) => {
    if (empty) rmSync(data, { recursive: true, force: true });
    return run([...files.map((file) => `e2e/${file.replaceAll(".", "\\.")}$`), `--output=test-results/${output}`, ...more]);
  };
  let result = once(i, ...(alone ? ["--retries=0"] : []));
  if (result !== 0 && alone) {
    console.log(`\n${files[0]} failed. Once more, on an empty database.\n`);
    result = once(`${i}-again`, "--retries=0");
  }
  failed = result || failed;
}
process.exit(failed);
