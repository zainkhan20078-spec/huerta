/**
 * Product image URL rules, shared by the till and the owner screens.
 * next.config.ts images.remotePatterns is the server-side half of isOptimizableProductImage:
 * the two must accept exactly the same URLs (tests/auth/image-allowlist.test.ts checks it).
 */

/** Public objects of the product-images bucket (the cropped 4:3 POS button photos). */
const PRODUCT_IMAGES_PATH = "/storage/v1/object/public/product-images/";

function parseUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Only http(s) URLs or same-origin paths may become an image source (never data:, blob:, javascript:). */
export function isSafeImageSrc(src: string | null | undefined): src is string {
  if (!src) return false;
  if (src.startsWith("/") && !src.startsWith("//")) return true;
  const url = parseUrl(src);
  return url !== null && (url.protocol === "https:" || url.protocol === "http:");
}

/**
 * True when next/image may optimise `src`: an https public object of the product-images
 * bucket on the host and port of NEXT_PUBLIC_SUPABASE_URL (inlined at build time), with no
 * query string and no credentials. Anything else (other projects, plain-http demo storage,
 * local paths) must render `unoptimized`, or /_next/image answers 400 and the photo breaks.
 */
export function isOptimizableProductImage(src: string): boolean {
  const project = parseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const url = parseUrl(src);
  if (!project || project.protocol !== "https:" || !url) return false;
  return (
    url.protocol === "https:" &&
    url.host === project.host &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.pathname.startsWith(PRODUCT_IMAGES_PATH) &&
    url.pathname.length > PRODUCT_IMAGES_PATH.length
  );
}
