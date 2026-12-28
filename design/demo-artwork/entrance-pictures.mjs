// Huerta entrance pictures: 12 crate labels, one per shop and season, 1200x900 WebP.
// Reuses the product artwork (design/demo-artwork). Only the ground changes: each shop keeps its colour all year.
//
//   node design/demo-artwork/entrance-pictures.mjs [--out public/demo/entrance]
//
// Keep the output out of public/demo/products: next.config.ts reads that folder as the list of product pictures.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const option = (name, otherwise) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : otherwise);
const artwork = path.resolve(option("--artwork", here)); // only needed when run from another folder
const out = path.resolve(option("--out", path.join(here, "..", "..", "public", "demo", "entrance")));

const sharp = createRequire(path.join(artwork, "build.mjs"))("sharp");
const lib = (file) => import(pathToFileURL(path.join(artwork, file)));
const { INK } = await lib("lib/inks.mjs");
const { BLEED, HEIGHT, WIDTH, print } = await lib("lib/print.mjs");

const SCALE = 1.5;
const LIMIT_BYTES = 80_000;
/** Shop 1 orange on blue, shop 2 red on lilac, shop 3 green on brick. */
const GROUNDS = [INK.cobalto, INK.lila, INK.ladrillo];
const SEASONS = {
  invierno: ["naranja", "granada", "borraja"],
  primavera: ["nispero", "fresa", "alcachofa"],
  verano: ["melocoton", "tomate-rama", "melon-piel-de-sapo"],
  otono: ["calabaza", "uva-negra", "acelga"],
};

await mkdir(out, { recursive: true });
const meta = {};
for (const [season, slugs] of Object.entries(SEASONS)) {
  for (const [i, slug] of slugs.entries()) {
    const { default: art } = await lib(`art/${slug}.mjs`);
    const svg = print({ slug, ...art, ground: GROUNDS[i] });
    if (/NaN|undefined|Infinity/.test(svg)) throw new Error(`${slug}: a shape would be missing`);
    const full = await sharp(Buffer.from(svg), { density: 72 * SCALE }).png().toBuffer({ resolveWithObject: true });
    const k = full.info.width / (WIDTH + 2 * BLEED);
    const cut = { left: BLEED * k, top: BLEED * k, width: WIDTH * k, height: HEIGHT * k };
    const picture = sharp(full.data).extract(Object.fromEntries(Object.entries(cut).map(([side, v]) => [side, Math.round(v)])));
    let quality = 84;
    let webp;
    do {
      quality -= 2;
      webp = await picture.clone().webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
    } while (webp.length > LIMIT_BYTES && quality > 62);
    await writeFile(path.join(out, `${slug}.webp`), webp);
    meta[slug] = { season, shop: i + 1, bytes: webp.length, quality };
    console.log(season.padEnd(10), i + 1, slug.padEnd(20), (webp.length / 1000).toFixed(0).padStart(3), "kB", `q${quality}`);
  }
}
if (process.argv.includes("--meta")) await writeFile(path.join(out, "..", "pictures.json"), JSON.stringify(meta, null, 1));
