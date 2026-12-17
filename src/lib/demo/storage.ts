import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { log } from "../log";
import type { DemoRole } from "./config";
import type { DemoDb } from "./db";

/**
 * Supabase Storage emulation for the demo backend (what @supabase/storage-js uses):
 *
 *   POST|PUT /object/<bucket>/<key>            upload (raw body or multipart; x-upsert) → { Key, Id }
 *   GET|HEAD /object/public/<bucket>/<key>     public buckets only, no key needed
 *   GET|HEAD /object/authenticated/<bucket>/<key>, /object/<bucket>/<key>   download with a key
 *   POST     /object/sign/<bucket>/<key>       { expiresIn } → { signedURL: "/object/sign/<bucket>/<key>?token=…" }
 *   POST     /object/sign/<bucket>             { expiresIn, paths } → [{ error, path, signedURL }]
 *   GET|HEAD /object/sign/<bucket>/<key>?token=…   serve with a valid, unexpired HMAC token
 *   DELETE   /object/<bucket>                  { prefixes } → deleted objects
 *   DELETE   /object/<bucket>/<key>
 *   POST     /object/list/<bucket>             { prefix, limit, offset, search, sortBy }
 *   GET      /bucket, /bucket/<id>
 *
 * Objects live at `<dataDir>/storage/<bucket>/<key>` with a sidecar `<key>#meta.json`
 * (content type, cache control, etag). `#` can never appear in a valid key, so sidecars and
 * temp files never collide with objects. Buckets (public flag, size and MIME limits) come
 * from the PGlite `storage.buckets` table created by the migration.
 */

export interface StorageRequest {
  method: string;
  /** Path segments after `storage/v1` (already percent-decoded). */
  segments: readonly string[];
  url: URL;
  headers: Headers;
  request: Request;
  /** null when no valid demo key was sent (only public and signed reads are allowed then). */
  role: DemoRole | null;
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_SIGN_SECONDS = 10 * 365 * 24 * 3600;
const META_SUFFIX = "#meta.json";
const BUCKET_NAME = /^[a-z0-9][a-z0-9_.-]{0,62}$/;
const KEY_SEGMENT = /^[A-Za-z0-9 _.\-()!@$&=+,;~']+$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const CONTENT_TYPE = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(\s*;\s*[A-Za-z0-9!#$&^_.+-]+=("[^"\r\n]*"|[A-Za-z0-9!#$&^_.+-]+))*$/;

class StorageHttpError extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    message: string,
  ) {
    super(message);
  }
}

function storageJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

function errorResponse(err: unknown): Response {
  if (err instanceof StorageHttpError) {
    return storageJson(err.status, { statusCode: String(err.status), error: err.error, message: err.message });
  }
  log.error("demo.storage_failed", {}, err);
  return storageJson(500, { statusCode: "500", error: "internal", message: "Unexpected error in the demo storage backend" });
}

const notFound = (message = "Object not found") => new StorageHttpError(404, "not_found", message);
const unauthorized = (message: string) => new StorageHttpError(403, "Unauthorized", message);

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

function storageRoot(db: DemoDb): string {
  return path.join(db.dataDir, "storage");
}

function validateBucketName(name: string): string {
  if (!BUCKET_NAME.test(name) || name.includes("..")) throw new StorageHttpError(400, "InvalidBucketName", "The bucket name is invalid");
  return name;
}

/** Validates an object key (no traversal, no absolute paths, no NUL/backslashes, Windows-safe). */
export function validateObjectKey(segments: readonly string[]): string[] {
  const invalid = () => new StorageHttpError(400, "InvalidKey", "Invalid object key");
  if (segments.length === 0 || segments.length > 32) throw invalid();
  for (const seg of segments) {
    if (seg === "" || seg === "." || seg === ".." || seg.length > 255) throw invalid();
    if (!KEY_SEGMENT.test(seg) || seg.endsWith(".") || seg.endsWith(" ") || WINDOWS_RESERVED.test(seg)) throw invalid();
  }
  if (segments.join("/").length > 1024) throw invalid();
  return [...segments];
}

function keySegments(key: string): string[] {
  return validateObjectKey(key.replace(/^\/+|\/+$/g, "").split("/"));
}

/** Resolves `<root>/<bucket>/<key>` and proves it stays inside the bucket directory. */
function objectPath(db: DemoDb, bucket: string, segments: readonly string[]): { bucketDir: string; file: string } {
  const bucketDir = path.resolve(storageRoot(db), validateBucketName(bucket));
  const file = path.resolve(bucketDir, ...validateObjectKey(segments));
  if (!file.startsWith(bucketDir + path.sep)) throw new StorageHttpError(400, "InvalidKey", "Invalid object key");
  return { bucketDir, file };
}

/** Defense in depth against symlinks: the real path must also stay inside the real bucket dir. */
async function assertRealPathInside(bucketDir: string, target: string): Promise<void> {
  const realBucket = await realpath(bucketDir);
  const realTarget = await realpath(target);
  if (realTarget !== realBucket && !realTarget.startsWith(realBucket + path.sep)) {
    throw new StorageHttpError(400, "InvalidKey", "Invalid object key");
  }
}

// ---------------------------------------------------------------------------
// Buckets & metadata
// ---------------------------------------------------------------------------

const BucketRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  public: z.boolean().nullable(),
  file_size_limit: z.number().nullable(),
  allowed_mime_types: z.array(z.string()).nullable(),
  created_at: z.string().nullable(),
});
type BucketRow = z.infer<typeof BucketRowSchema>;

const BUCKET_COLUMNS = `id, name, public, file_size_limit::float8 as file_size_limit, to_json(allowed_mime_types) as allowed_mime_types,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at`;

async function listBuckets(db: DemoDb): Promise<BucketRow[]> {
  return z.array(BucketRowSchema).parse(await db.query(`select ${BUCKET_COLUMNS} from storage.buckets order by id`));
}

async function getBucket(db: DemoDb, id: string): Promise<BucketRow> {
  validateBucketName(id);
  const rows = z.array(BucketRowSchema).parse(await db.query(`select ${BUCKET_COLUMNS} from storage.buckets where id = $1`, [id]));
  if (rows.length === 0) throw new StorageHttpError(404, "Bucket not found", "Bucket not found");
  return rows[0];
}

function bucketJson(b: BucketRow) {
  return {
    id: b.id,
    name: b.name,
    owner: "",
    public: b.public === true,
    file_size_limit: b.file_size_limit,
    allowed_mime_types: b.allowed_mime_types,
    created_at: b.created_at,
    updated_at: b.created_at,
  };
}

const MetaSchema = z.object({
  id: z.string(),
  contentType: z.string(),
  cacheControl: z.string(),
  size: z.number(),
  etag: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
type ObjectMeta = z.infer<typeof MetaSchema>;

const EXTENSION_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".txt": "text/plain",
};

async function readMeta(file: string): Promise<ObjectMeta | null> {
  try {
    const parsed = MetaSchema.safeParse(JSON.parse(await readFile(file + META_SUFFIX, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function statFile(file: string): Promise<{ size: number; mtime: Date } | null> {
  try {
    const s = await stat(file);
    return s.isFile() ? { size: s.size, mtime: s.mtime } : null;
  } catch {
    return null;
  }
}

function normalizeCacheControl(raw: string | null | undefined): string {
  const v = (raw ?? "").trim();
  if (/^\d{1,10}$/.test(v)) return `max-age=${v}`;
  if (/^max-age=\d{1,10}$/.test(v) || v === "no-cache") return v;
  return "max-age=3600";
}

function normalizeContentType(raw: string | null | undefined): string {
  const v = (raw ?? "").trim();
  return v !== "" && v.length <= 200 && CONTENT_TYPE.test(v) ? v : "application/octet-stream";
}

function baseMime(contentType: string): string {
  return contentType.split(";")[0].trim().toLowerCase();
}

function mimeAllowed(contentType: string, allowed: readonly string[] | null): boolean {
  if (!allowed || allowed.length === 0) return true;
  const mime = baseMime(contentType);
  return allowed.some((a) => {
    const rule = a.trim().toLowerCase();
    return rule === mime || (rule.endsWith("/*") && mime.startsWith(rule.slice(0, -1)));
  });
}

function fileObjectJson(bucket: string, key: string, meta: ObjectMeta) {
  return {
    name: key,
    bucket_id: bucket,
    owner: "",
    id: meta.id,
    updated_at: meta.updatedAt,
    created_at: meta.createdAt,
    last_accessed_at: meta.updatedAt,
    metadata: {
      eTag: `"${meta.etag}"`,
      size: meta.size,
      mimetype: meta.contentType,
      cacheControl: meta.cacheControl,
      lastModified: meta.updatedAt,
      contentLength: meta.size,
      httpStatusCode: 200,
    },
  };
}

// ---------------------------------------------------------------------------
// Signed URLs (HMAC token with a per-process random secret)
// ---------------------------------------------------------------------------

const SECRET_KEY = Symbol.for("fruterias.demo.storage.signing-secret");

function signingSecret(): Buffer {
  const store = globalThis as unknown as Record<symbol, Buffer | undefined>;
  let secret = store[SECRET_KEY];
  if (!secret) {
    secret = randomBytes(32);
    store[SECRET_KEY] = secret;
  }
  return secret;
}

const TokenPayloadSchema = z.object({ u: z.string(), e: z.number().int() });

export function signObjectToken(objectRef: string, expiresAtSeconds: number): string {
  const payload = Buffer.from(JSON.stringify({ u: objectRef, e: expiresAtSeconds }), "utf8").toString("base64url");
  const mac = createHmac("sha256", signingSecret()).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifyObjectToken(token: string, objectRef: string, nowSeconds: number): "ok" | "invalid" | "expired" {
  const parts = token.split(".");
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") return "invalid";
  const expected = createHmac("sha256", signingSecret()).update(parts[0]).digest();
  const given = Buffer.from(parts[1], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return "invalid";
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return "invalid";
  }
  const parsed = TokenPayloadSchema.safeParse(payload);
  if (!parsed.success || parsed.data.u !== objectRef) return "invalid";
  return parsed.data.e < nowSeconds ? "expired" : "ok";
}

const SignBodySchema = z.object({ expiresIn: z.coerce.number().int().positive().max(MAX_SIGN_SECONDS) });
const SignManyBodySchema = z.object({
  expiresIn: z.coerce.number().int().positive().max(MAX_SIGN_SECONDS),
  paths: z.array(z.string()).min(1).max(1000),
});

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 1024 * 1024) throw new StorageHttpError(413, "Payload too large", "The request body is too large");
  try {
    return text.trim() === "" ? {} : JSON.parse(text);
  } catch {
    throw new StorageHttpError(400, "InvalidJSON", "Invalid JSON body");
  }
}

async function readUpload(req: StorageRequest): Promise<{ bytes: Uint8Array; contentType: string; cacheControl: string }> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    throw new StorageHttpError(413, "Payload too large", "The object exceeded the maximum allowed size");
  }
  const requestType = req.headers.get("content-type") ?? "";
  if (requestType.toLowerCase().startsWith("multipart/form-data")) {
    const form = await req.request.formData();
    let file: File | null = null;
    for (const [, value] of form) {
      if (typeof value !== "string") {
        file = value;
        break;
      }
    }
    if (!file) throw new StorageHttpError(400, "InvalidRequest", "No file found in the multipart body");
    const cacheField = form.get("cacheControl");
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      contentType: normalizeContentType(file.type),
      cacheControl: normalizeCacheControl(typeof cacheField === "string" ? cacheField : null),
    };
  }
  return {
    bytes: new Uint8Array(await req.request.arrayBuffer()),
    contentType: normalizeContentType(requestType),
    cacheControl: normalizeCacheControl(req.headers.get("cache-control")),
  };
}

async function upload(db: DemoDb, req: StorageRequest, bucketId: string, segments: readonly string[], method: "POST" | "PUT"): Promise<Response> {
  if (req.role !== "service_role") throw unauthorized("new row violates row-level security policy");
  const bucket = await getBucket(db, bucketId);
  const { bucketDir, file } = objectPath(db, bucket.id, segments);
  const key = segments.join("/");
  const upsert = method === "PUT" || (req.headers.get("x-upsert") ?? "").toLowerCase() === "true";

  const { bytes, contentType, cacheControl } = await readUpload(req);
  if (bytes.byteLength > MAX_UPLOAD_BYTES || (bucket.file_size_limit !== null && bytes.byteLength > bucket.file_size_limit)) {
    throw new StorageHttpError(413, "Payload too large", "The object exceeded the maximum allowed size");
  }
  if (!mimeAllowed(contentType, bucket.allowed_mime_types)) {
    throw new StorageHttpError(415, "invalid_mime_type", `mime type ${baseMime(contentType)} is not supported`);
  }

  const existing = await statFile(file);
  if (existing && !upsert) throw new StorageHttpError(409, "Duplicate", "The resource already exists");

  const dir = path.dirname(file);
  try {
    await mkdir(dir, { recursive: true });
  } catch {
    throw new StorageHttpError(400, "InvalidKey", "The object key conflicts with an existing object");
  }
  await assertRealPathInside(bucketDir, dir);

  const now = new Date().toISOString();
  const previous = existing ? await readMeta(file) : null;
  const meta: ObjectMeta = {
    id: previous?.id ?? randomUUID(),
    contentType,
    cacheControl,
    size: bytes.byteLength,
    etag: createHash("md5").update(bytes).digest("hex"),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
  const tmp = `${file}#upload-${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    if (err instanceof Error && /EISDIR|ENOTDIR|EEXIST|EPERM/.test(err.message)) {
      throw new StorageHttpError(400, "InvalidKey", "The object key conflicts with an existing object");
    }
    throw err;
  }
  await writeFile(file + META_SUFFIX, JSON.stringify(meta));
  return storageJson(200, { Key: `${bucket.id}/${key}`, Id: meta.id });
}

function safeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
  return cleaned === "" ? "download" : cleaned;
}

async function serveObject(db: DemoDb, req: StorageRequest, bucketId: string, segments: readonly string[]): Promise<Response> {
  const { bucketDir, file } = objectPath(db, bucketId, segments);
  const info = await statFile(file);
  if (!info) throw notFound();
  await assertRealPathInside(bucketDir, file);
  const meta = await readMeta(file);
  const contentType = meta?.contentType ?? EXTENSION_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const etag = `"${meta?.etag ?? `${info.size}-${info.mtime.getTime()}`}"`;

  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": meta?.cacheControl ?? "max-age=3600",
    ETag: etag,
    "Last-Modified": info.mtime.toUTCString(),
    "X-Content-Type-Options": "nosniff",
    // Objects are served from the app's own origin: never let an uploaded file run scripts.
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  });
  const download = req.url.searchParams.get("download");
  if (download !== null) {
    headers.set("Content-Disposition", `attachment; filename="${safeFilename(download || path.basename(file))}"`);
  }
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(info.size));
  if (req.method.toUpperCase() === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(new Uint8Array(await readFile(file)), { status: 200, headers });
}

async function createSignedUrl(db: DemoDb, req: StorageRequest, bucketId: string, segments: readonly string[]): Promise<Response> {
  if (req.role !== "service_role") throw unauthorized("new row violates row-level security policy");
  const bucket = await getBucket(db, bucketId);
  const parsed = SignBodySchema.safeParse(await readJsonBody(req.request));
  if (!parsed.success) throw new StorageHttpError(400, "InvalidRequest", "body must have a positive integer expiresIn");
  const { file } = objectPath(db, bucket.id, segments);
  if (!(await statFile(file))) throw notFound();
  const key = segments.join("/");
  const token = signObjectToken(`${bucket.id}/${key}`, Math.floor(Date.now() / 1000) + parsed.data.expiresIn);
  return storageJson(200, { signedURL: `/object/sign/${bucket.id}/${key}?token=${token}` });
}

async function createSignedUrls(db: DemoDb, req: StorageRequest, bucketId: string): Promise<Response> {
  if (req.role !== "service_role") throw unauthorized("new row violates row-level security policy");
  const bucket = await getBucket(db, bucketId);
  const parsed = SignManyBodySchema.safeParse(await readJsonBody(req.request));
  if (!parsed.success) throw new StorageHttpError(400, "InvalidRequest", "body must have expiresIn and paths");
  const exp = Math.floor(Date.now() / 1000) + parsed.data.expiresIn;
  const results = [];
  for (const p of parsed.data.paths) {
    try {
      const segments = keySegments(p);
      const { file } = objectPath(db, bucket.id, segments);
      if (!(await statFile(file))) throw notFound();
      const key = segments.join("/");
      results.push({ error: null, path: p, signedURL: `/object/sign/${bucket.id}/${key}?token=${signObjectToken(`${bucket.id}/${key}`, exp)}` });
    } catch (err) {
      results.push({ error: err instanceof StorageHttpError ? err.message : "Either the object does not exist or you do not have access to it", path: p, signedURL: null });
    }
  }
  return storageJson(200, results);
}

async function serveSigned(db: DemoDb, req: StorageRequest, bucketId: string, segments: readonly string[]): Promise<Response> {
  validateBucketName(bucketId);
  validateObjectKey(segments);
  const token = req.url.searchParams.get("token");
  if (!token) throw new StorageHttpError(400, "InvalidSignature", "Querystring must have required property 'token'");
  const verdict = verifyObjectToken(token, `${bucketId}/${segments.join("/")}`, Math.floor(Date.now() / 1000));
  if (verdict === "expired") throw new StorageHttpError(400, "InvalidJWT", "jwt expired");
  if (verdict !== "ok") throw new StorageHttpError(400, "InvalidSignature", "The signature is invalid");
  return serveObject(db, req, bucketId, segments);
}

async function removeObject(db: DemoDb, bucketId: string, key: string): Promise<ReturnType<typeof fileObjectJson> | null> {
  const segments = keySegments(key);
  const { bucketDir, file } = objectPath(db, bucketId, segments);
  const info = await statFile(file);
  if (!info) return null;
  await assertRealPathInside(bucketDir, file);
  const meta = (await readMeta(file)) ?? {
    id: randomUUID(),
    contentType: "application/octet-stream",
    cacheControl: "max-age=3600",
    size: info.size,
    etag: "",
    createdAt: info.mtime.toISOString(),
    updatedAt: info.mtime.toISOString(),
  };
  await rm(file, { force: true });
  await rm(file + META_SUFFIX, { force: true });
  // Storage has no real folders: drop the directories this object leaves empty.
  for (let dir = path.dirname(file); dir.startsWith(bucketDir + path.sep); dir = path.dirname(dir)) {
    try {
      await rmdir(dir);
    } catch {
      break; // not empty (or already gone)
    }
  }
  return fileObjectJson(bucketId, segments.join("/"), meta);
}

const RemoveBodySchema = z.object({ prefixes: z.array(z.string()).max(1000) });

async function removeMany(db: DemoDb, req: StorageRequest, bucketId: string): Promise<Response> {
  if (req.role !== "service_role") throw unauthorized("new row violates row-level security policy");
  const bucket = await getBucket(db, bucketId);
  const parsed = RemoveBodySchema.safeParse(await readJsonBody(req.request));
  if (!parsed.success) throw new StorageHttpError(400, "InvalidRequest", "body must have required property 'prefixes'");
  const removed = [];
  for (const prefix of parsed.data.prefixes) {
    const obj = await removeObject(db, bucket.id, prefix);
    if (obj) removed.push(obj);
  }
  return storageJson(200, removed);
}

const ListBodySchema = z.object({
  prefix: z.string().optional().default(""),
  limit: z.coerce.number().int().min(1).max(1000).optional().default(100),
  offset: z.coerce.number().int().min(0).optional().default(0),
  search: z.string().optional().default(""),
  sortBy: z.object({ column: z.string().optional(), order: z.string().optional() }).optional(),
});

async function listObjects(db: DemoDb, req: StorageRequest, bucketId: string): Promise<Response> {
  if (req.role === null) throw unauthorized("headers must have required property 'authorization'");
  const bucket = await getBucket(db, bucketId);
  if (req.role !== "service_role" && bucket.public !== true) throw notFound("Bucket not found");
  const parsed = ListBodySchema.safeParse(await readJsonBody(req.request));
  if (!parsed.success) throw new StorageHttpError(400, "InvalidRequest", "Invalid list options");
  const { prefix, limit, offset, search, sortBy } = parsed.data;
  const prefixSegments = prefix.replace(/^\/+|\/+$/g, "") === "" ? [] : keySegments(prefix);
  const bucketDir = path.resolve(storageRoot(db), bucket.id);
  const dir = prefixSegments.length > 0 ? objectPath(db, bucket.id, prefixSegments).file : bucketDir;

  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((n) => !n.includes("#"));
  } catch {
    names = [];
  }
  const needle = search.toLowerCase();
  const entries = [];
  for (const name of names.filter((n) => n.toLowerCase().includes(needle))) {
    const full = path.join(dir, name);
    const s = await stat(full).catch(() => null);
    if (!s) continue;
    if (s.isDirectory()) {
      entries.push({ name, id: null, updated_at: null, created_at: null, last_accessed_at: null, metadata: null });
    } else {
      const meta = await readMeta(full);
      const json = meta ? fileObjectJson(bucket.id, name, meta) : null;
      entries.push(json ?? { name, id: null, updated_at: null, created_at: null, last_accessed_at: null, metadata: null });
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  if (sortBy?.order?.toLowerCase() === "desc") entries.reverse();
  return storageJson(200, entries.slice(offset, offset + limit));
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function handleStorage(db: DemoDb, req: StorageRequest): Promise<Response> {
  try {
    const method = req.method.toUpperCase();
    const [head, ...rest] = req.segments;
    const read = method === "GET" || method === "HEAD";

    if (head === "bucket") {
      if (req.role === null) throw unauthorized("headers must have required property 'authorization'");
      if (!read) throw new StorageHttpError(405, "MethodNotAllowed", "Bucket management is not supported in demo mode");
      if (rest.length === 0) return storageJson(200, (await listBuckets(db)).map(bucketJson));
      if (rest.length === 1) return storageJson(200, bucketJson(await getBucket(db, rest[0])));
      throw notFound("Route not found");
    }
    if (head !== "object" || rest.length === 0) throw notFound("Route not found");

    const [kind, ...tail] = rest;
    if (kind === "public" && read) {
      const [bucketId, ...key] = tail;
      if (!bucketId) throw notFound();
      const bucket = await getBucket(db, bucketId);
      if (bucket.public !== true) throw notFound("Bucket not found");
      return await serveObject(db, req, bucket.id, key);
    }
    if (kind === "sign") {
      const [bucketId, ...key] = tail;
      if (!bucketId) throw notFound();
      if (read) return await serveSigned(db, req, bucketId, key);
      if (method === "POST") return key.length === 0 ? await createSignedUrls(db, req, bucketId) : await createSignedUrl(db, req, bucketId, key);
      throw new StorageHttpError(405, "MethodNotAllowed", "Method not allowed");
    }
    if (kind === "list" && method === "POST") {
      if (tail.length !== 1) throw notFound("Route not found");
      return await listObjects(db, req, tail[0]);
    }

    // Keyed routes from here on.
    if (req.role === null) throw unauthorized("headers must have required property 'authorization'");
    if (kind === "authenticated" && read) {
      const [bucketId, ...key] = tail;
      if (!bucketId) throw notFound();
      const bucket = await getBucket(db, bucketId);
      if (req.role !== "service_role" && bucket.public !== true) throw notFound();
      return await serveObject(db, req, bucket.id, key);
    }

    const bucketId = kind;
    const key = tail;
    if (read) {
      const bucket = await getBucket(db, bucketId);
      if (req.role !== "service_role" && bucket.public !== true) throw notFound();
      return await serveObject(db, req, bucket.id, key);
    }
    if (method === "POST" || method === "PUT") return await upload(db, req, bucketId, key, method);
    if (method === "DELETE") {
      if (key.length === 0) return await removeMany(db, req, bucketId);
      if (req.role !== "service_role") throw unauthorized("new row violates row-level security policy");
      const bucket = await getBucket(db, bucketId);
      const removed = await removeObject(db, bucket.id, validateObjectKey(key).join("/"));
      if (!removed) throw notFound();
      return storageJson(200, { message: "Successfully deleted" });
    }
    throw new StorageHttpError(405, "MethodNotAllowed", "Method not allowed");
  } catch (err) {
    return errorResponse(err);
  }
}
