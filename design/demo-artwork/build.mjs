// Draws the demo product pictures and writes them as 800x600 WebP.
//
//   node design/demo-artwork/build.mjs                    every product, into public/demo/products
//   node design/demo-artwork/build.mjs --only kiwi,nuez   just these
//   node design/demo-artwork/build.mjs --svg some/dir     also keep the SVG sources there
//   node design/demo-artwork/build.mjs --out some/dir     write somewhere else
//
// Every picture is code in ./art/<slug>.mjs; nothing is traced, downloaded or generated.
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { BLEED, HEIGHT, print, WIDTH } from "./lib/print.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const LIMIT_BYTES = 60 * 1000;

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
};
const outDir = path.resolve(option("--out") ?? path.join(here, "..", "..", "public", "demo", "products"));
const svgDir = option("--svg");
const only = option("--only")?.split(",");

const files = (await readdir(path.join(here, "art"))).filter((f) => f.endsWith(".mjs")).sort();
await mkdir(outDir, { recursive: true });
if (svgDir) await mkdir(svgDir, { recursive: true });

let tooBig = 0;
let broken = 0;
for (const file of files) {
  const slug = file.slice(0, -4);
  if (only && !only.includes(slug)) continue;
  const { default: art } = await import(`./art/${file}`);
  const svg = print({ slug, ...art });
  if (svgDir) await writeFile(path.join(svgDir, `${slug}.svg`), svg);
  // A bad number does not stop the renderer: the shape is just left out.
  if (/NaN|undefined|Infinity/.test(svg)) {
    broken++;
    console.error(`${slug}: a shape has NaN or undefined in it and would be missing`);
  }

  const trimmed = await sharp(Buffer.from(svg)).extract({ left: BLEED, top: BLEED, width: WIDTH, height: HEIGHT }).png().toBuffer();

  // Best quality that fits the size limit.
  let quality = 90;
  let webp = await sharp(trimmed).webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
  while (webp.length > LIMIT_BYTES && quality > 58) {
    quality -= 4;
    webp = await sharp(trimmed).webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
  }
  if (webp.length > LIMIT_BYTES) tooBig++;

  await writeFile(path.join(outDir, `${slug}.webp`), webp);
  console.log(`${slug.padEnd(22)} ${(webp.length / 1000).toFixed(1).padStart(5)} kB  q${quality}`);
}
if (tooBig) console.error(`${tooBig} picture(s) over 60 kB.`);
if (tooBig || broken) process.exit(1);
