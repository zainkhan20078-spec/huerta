import { readdirSync } from "node:fs";

/**
 * The product pictures the public demo has, by file name without ".webp" (the product's name
 * in lower case, without accents, ñ as n, hyphens for spaces). Read at build time by
 * next.config.ts: a product only gets an image_url for a file that is there.
 */

export const DEMO_IMAGES_DIR = "public/demo/products";

export function demoImageSlugs(dir: string = DEMO_IMAGES_DIR): string[] {
  try {
    return readdirSync(dir)
      .filter((file) => file.endsWith(".webp"))
      .map((file) => file.slice(0, -".webp".length))
      .sort();
  } catch (err) {
    // No pictures yet: every tile shows the product's name.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}
