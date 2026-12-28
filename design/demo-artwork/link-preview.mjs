// The picture a chat or a social network shows for a link to the public demo: 1200x630 JPEG.
// Made of the approved entrance pictures, the wordmark and the app's own typeface.
//
//   npm run build && node design/demo-artwork/link-preview.mjs [--out public/demo/link-preview.jpg]
//
// It takes the typeface from the build (next/font downloads Archivo then), and it draws with the
// browser of the test suites. Run it again when one of its three pictures or the wordmark changes.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const option = (name, otherwise) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : otherwise);
const root = path.resolve(option("--root", path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")));
const out = path.resolve(root, option("--out", "public/demo/link-preview.jpg"));
const { chromium } = createRequire(path.join(root, "package.json"))("@playwright/test");

/** One crate for each shop, in shop order (GROUNDS in src/lib/public-demo/entrance.ts). `x`: what of the picture to show. */
const CRATES = [
  { slug: "naranja", ground: "#2455a3", x: "74%" },
  { slug: "uva-negra", ground: "#b8a2d0", x: "88%" },
  { slug: "borraja", ground: "#af432b", x: "80%" },
];

const data = (file, type) => `data:${type};base64,${readFileSync(path.join(root, file)).toString("base64")}`;
const built = path.join(root, option("--build", ".next/static"));
const sheet = readdirSync(built, { recursive: true }).filter((file) => file.endsWith(".css")).map((file) => readFileSync(path.join(built, file), "utf8")).join("");
const latin = /@font-face\{font-family:Archivo;[^}]*url\(([^)]+)\)[^}]*unicode-range:U\+\?\?/.exec(sheet)?.[1];
if (!latin) throw new Error("No Archivo in the build: run `npm run build` first.");
const brand = readFileSync(path.join(root, "src/components/ui/BrandMark.tsx"), "utf8");
const [letters, comma] = ["LETTERS", "COMMA"].map((name) => new RegExp(`const ${name} = "([^"]+)"`).exec(brand)[1]);

const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Archivo; font-weight: 100 900; font-stretch: 62% 125%; src: url(${`data:font/woff2;base64,${readFileSync(path.join(built, "media", path.basename(latin))).toString("base64")}`}) }
* { margin: 0; box-sizing: border-box }
body { width: 1200px; height: 630px; display: grid; grid-template-rows: 400px 230px; background: #fff; color: #18181b; font-family: Archivo; -webkit-font-smoothing: antialiased }
.crates { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; background: #fff }
.crates i { background-size: auto 118%; background-position-y: 50% }
.name { display: grid; grid-template-columns: 403px 1fr; align-items: center }
svg { height: 92px; margin-left: 40px; display: block }
b { display: block; font-size: 45px; line-height: 1.1; font-weight: 750; letter-spacing: -0.012em }
span { display: block; margin-top: 12px; font-size: 32px; line-height: 1.2; color: #52525b }
</style>
<div class="crates">${CRATES.map(({ slug, ground, x }) => `<i style="background-color:${ground};background-image:url(${data(`public/demo/entrance/${slug}.webp`, "image/webp")});background-position-x:${x}"></i>`).join("")}</div>
<div class="name"><svg viewBox="5.5 -70 299.4 84.3"><path fill="#18181b" d="${letters}"/><path fill="#15803d" d="${comma}"/></svg>
<p><b>Till, stock and buying<br>for three fruit shops</b><span lang="es">Caja, stock y compra de tres fruterías</span></p></div>`;

const browser = await chromium.launch(process.env.CI ? {} : { channel: "msedge", args: ["--disable-gpu", "--disable-software-rasterizer"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
const picture = await page.screenshot({ path: out, type: "jpeg", quality: 86 });
await browser.close();
console.log(`${out}: ${Math.round(picture.length / 1000)} kB`);
