import { STORAGE_BUCKETS } from "@/lib/supabase/server";

/**
 * Server-side resolution of the product_image_url the browser sends back with
 * confirmUnloading (the crop analyze-crate-photo uploaded). It becomes the POS button
 * image, so it must name an object of OUR public product-images bucket; anything else
 * (other hosts, other buckets, query strings, traversal) is rejected.
 */

const MAX_OBJECT_PATH = 512;
/** Segments of [A-Za-z0-9_.-] that do not start with a dot: no "", ".", ".." or hidden names. */
const OBJECT_PATH = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;

/** `publicUrlFor(path)` = the service storage client's getPublicUrl for the product-images bucket. */
export type PublicUrlFor = (objectPath: string) => string;

/**
 * Returns the canonical public URL to store, or null. Accepted inputs:
 * - the public URL our storage client builds for the bucket (`publicUrlFor("")` + path),
 *   whatever the deployment (hosted *.supabase.co, local, or a base path such as the demo);
 * - a storage ref "product-images/<path>".
 * The stored value is rebuilt from the object path, never copied from the input.
 */
export function resolveProductImageUrl(raw: string, publicUrlFor: PublicUrlFor): string | null {
  const prefix = publicUrlFor("");
  const refPrefix = `${STORAGE_BUCKETS.productImages}/`;
  let objectPath: string;
  if (prefix.length > refPrefix.length && raw.startsWith(prefix)) objectPath = raw.slice(prefix.length);
  else if (raw.startsWith(refPrefix)) objectPath = raw.slice(refPrefix.length);
  else return null;
  if (objectPath.length === 0 || objectPath.length > MAX_OBJECT_PATH || !OBJECT_PATH.test(objectPath)) return null;
  const canonical = publicUrlFor(objectPath);
  return canonical === `${prefix}${objectPath}` ? canonical : null;
}
