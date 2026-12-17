import "server-only";
import { randomUUID } from "node:crypto";
import { getServiceClient, STORAGE_BUCKETS, type ServiceClient } from "../supabase/server";
import { madridToday } from "../time";

/**
 * Server-side Supabase Storage helpers (service role, after authorization).
 *
 * References stored in the DB use the form "<bucket>/<path>" (e.g.
 * "unloading-photos/2026/12/16/<uuid>.jpg"), so a private object keeps its bucket.
 */

export type StorageBucket = (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];

const PUBLIC_BUCKETS: ReadonlySet<StorageBucket> = new Set<StorageBucket>([STORAGE_BUCKETS.productImages]);
const SAFE_PATH = /^(?!\/)(?!.*\.\.)[A-Za-z0-9/_.-]{1,512}$/;

export class StorageError extends Error {
  constructor(
    readonly bucket: string,
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = "StorageError";
  }
}

/** "YYYY/MM/DD/<uuid>.<ext>" for the Europe/Madrid business day of `at`. */
export function datedObjectPath(ext: string, at: Date = new Date(), id: string = randomUUID()): string {
  const [y, m, d] = madridToday(at).split("-");
  return `${y}/${m}/${d}/${id}.${ext}`;
}

export function storageRef(bucket: StorageBucket, path: string): string {
  return `${bucket}/${path}`;
}

export interface UploadOptions {
  client?: ServiceClient;
  cacheControl?: string;
}

/** Uploads bytes (never overwrites). publicUrl is set only for public buckets. Throws StorageError. */
export async function uploadObject(
  bucket: StorageBucket,
  path: string,
  bytes: Uint8Array,
  contentType: string,
  options: UploadOptions = {},
): Promise<{ path: string; publicUrl: string | null }> {
  if (!SAFE_PATH.test(path)) throw new StorageError(bucket, path, "unsafe object path");
  const client = options.client ?? getServiceClient();
  const store = client.storage.from(bucket);
  const { data, error } = await store.upload(path, bytes, {
    contentType,
    upsert: false,
    cacheControl: options.cacheControl ?? "31536000",
  });
  if (error) throw new StorageError(bucket, path, error.message);
  const storedPath = data.path;
  const publicUrl = PUBLIC_BUCKETS.has(bucket) ? store.getPublicUrl(storedPath).data.publicUrl : null;
  return { path: storedPath, publicUrl };
}
