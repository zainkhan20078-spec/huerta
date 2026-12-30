import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEMO_ANON_KEY } from "@/lib/demo/config";
import { signObjectToken, validateObjectKey } from "@/lib/demo/storage";
import { fixtureScripts } from "./fixture-schema";
import { BASE_URL, anonClient, demoClient, demoFetch, rawRequest, setupDemoEnv, type DemoEnv } from "./helpers";

let env: DemoEnv;
let db: SupabaseClient;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 250, 251, 252]);

beforeAll(async () => {
  env = await setupDemoEnv(fixtureScripts);
  db = demoClient();
});

afterAll(async () => {
  await env?.cleanup();
});

async function bytesOf(res: Response): Promise<Uint8Array> {
  return new Uint8Array(await res.arrayBuffer());
}

describe("storage", () => {
  it("uploads to a public bucket and serves the bytes at the public URL without a key", async () => {
    const key = "products/naranja/2026-12-16-photo.png";
    const { data, error } = await db.storage
      .from("product-images")
      .upload(key, PNG, { contentType: "image/png", upsert: false, cacheControl: "31536000" });
    expect(error).toBeNull();
    expect(data?.path).toBe(key);
    expect(data?.fullPath).toBe(`product-images/${key}`);

    const publicUrl = db.storage.from("product-images").getPublicUrl(key).data.publicUrl;
    expect(publicUrl).toBe(`${BASE_URL}/storage/v1/object/public/product-images/${key}`);

    const res = await demoFetch(publicUrl);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("max-age=31536000");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await bytesOf(res)).toEqual(PNG);

    const etag = res.headers.get("etag");
    expect(etag).toBeTruthy();
    const cached = await demoFetch(publicUrl, { headers: { "If-None-Match": etag ?? "" } });
    expect(cached.status).toBe(304);
  });

  it("refuses duplicates without upsert and overwrites with upsert", async () => {
    const key = "dup/test.png";
    expect((await db.storage.from("product-images").upload(key, PNG, { contentType: "image/png" })).error).toBeNull();
    const dup = await db.storage.from("product-images").upload(key, PNG, { contentType: "image/png" });
    expect(dup.error).not.toBeNull();

    const replacement = new Uint8Array([...PNG, 9, 9]);
    const up = await db.storage.from("product-images").upload(key, replacement, { contentType: "image/png", upsert: true });
    expect(up.error).toBeNull();
    const downloaded = await db.storage.from("product-images").download(key);
    expect(downloaded.error).toBeNull();
    expect(new Uint8Array(await (downloaded.data as Blob).arrayBuffer())).toEqual(replacement);
  });

  it("accepts multipart (Blob) uploads", async () => {
    const blob = new Blob([PNG], { type: "image/webp" });
    const { error } = await db.storage.from("product-images").upload("blob/test.webp", blob, { cacheControl: "60" });
    expect(error).toBeNull();
    const res = await demoFetch(db.storage.from("product-images").getPublicUrl("blob/test.webp").data.publicUrl);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toBe("max-age=60");
    expect(await bytesOf(res)).toEqual(PNG);
  });

  it("enforces bucket MIME types and size limits", async () => {
    const pdf = await db.storage.from("product-images").upload("bad/file.pdf", PNG, { contentType: "application/pdf" });
    expect(pdf.error).not.toBeNull();
    const big = await db.storage.from("product-images").upload("bad/big.png", new Uint8Array(1048577), { contentType: "image/png" });
    expect(big.error).not.toBeNull();
    const missingBucket = await db.storage.from("nope").upload("x.png", PNG, { contentType: "image/png" });
    expect(missingBucket.error).not.toBeNull();
  });

  it("keeps private buckets private and serves them via signed URLs", async () => {
    const key = "2026/12/factura 001.pdf";
    const pdf = new TextEncoder().encode("%PDF-1.4 demo");
    expect((await db.storage.from("invoice-scans").upload(key, pdf, { contentType: "application/pdf" })).error).toBeNull();

    const publicTry = await demoFetch(`${BASE_URL}/storage/v1/object/public/invoice-scans/${encodeURI(key)}`);
    expect(publicTry.status).toBe(404);
    const anonTry = await anonClient().storage.from("invoice-scans").download(key);
    expect(anonTry.error).not.toBeNull();

    const { data, error } = await db.storage.from("invoice-scans").createSignedUrl(key, 600);
    expect(error).toBeNull();
    const signedUrl = data?.signedUrl ?? "";
    expect(signedUrl.startsWith(`${BASE_URL}/storage/v1/object/sign/invoice-scans/`)).toBe(true);
    const res = await demoFetch(signedUrl);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(await bytesOf(res)).toEqual(pdf);

    const download = await demoFetch(`${signedUrl}&download=factura.pdf`);
    expect(download.headers.get("content-disposition")).toBe('attachment; filename="factura.pdf"');

    const tampered = new URL(signedUrl);
    tampered.searchParams.set("token", `${tampered.searchParams.get("token")}x`);
    expect((await demoFetch(tampered.toString())).status).toBe(400);

    const otherObject = signedUrl.replace("factura%20001.pdf", "other.pdf");
    expect((await demoFetch(otherObject)).status).toBe(400);

    const expired = signObjectToken(`invoice-scans/${key}`, Math.floor(Date.now() / 1000) - 10);
    const expiredRes = await demoFetch(`${BASE_URL}/storage/v1/object/sign/invoice-scans/${encodeURI(key)}?token=${expired}`);
    expect(expiredRes.status).toBe(400);
    expect(((await expiredRes.json()) as { message: string }).message).toBe("jwt expired");

    const many = await db.storage.from("invoice-scans").createSignedUrls([key, "missing.pdf"], 60);
    expect(many.error).toBeNull();
    expect(many.data?.[0].signedUrl).toContain("token=");
    expect(many.data?.[1].error).toBeTruthy();
  });

  it("lists buckets and objects, removes objects", async () => {
    const buckets = await db.storage.listBuckets();
    expect(buckets.data?.map((b) => b.id)).toEqual(["invoice-scans", "product-images"]);

    await db.storage.from("product-images").upload("rm/a.png", PNG, { contentType: "image/png" });
    await db.storage.from("product-images").upload("rm/b.png", PNG, { contentType: "image/png" });
    const listed = await db.storage.from("product-images").list("rm");
    expect(listed.data?.map((o) => o.name)).toEqual(["a.png", "b.png"]);

    const removed = await db.storage.from("product-images").remove(["rm/a.png", "rm/b.png", "rm/missing.png"]);
    expect(removed.error).toBeNull();
    expect(removed.data?.map((o) => o.name).sort()).toEqual(["rm/a.png", "rm/b.png"]);
    const gone = await demoFetch(db.storage.from("product-images").getPublicUrl("rm/a.png").data.publicUrl);
    expect(gone.status).toBe(404);
    const top = await db.storage.from("product-images").list();
    expect(top.data?.map((o) => o.name)).not.toContain("rm"); // emptied folders disappear
  });

  it("rejects path traversal and unsafe keys without touching the filesystem outside the bucket", async () => {
    const attempts = [
      "rest/../../secret.png",
      "%2e%2e/%2e%2e/secret.png",
      "..%2Fsecret.png",
      "..%5Csecret.png",
      "a%00b.png",
      "C:%5Cwindows%5Cwin.ini",
      "con.png",
      "trailingdot.",
    ];
    for (const attempt of attempts) {
      const res = await rawRequest(`storage/v1/object/product-images/${attempt}`, {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: PNG,
      });
      expect(res.status, attempt).toBeGreaterThanOrEqual(400);
      expect(res.status, attempt).toBeLessThan(500);
    }
    const reads = ["..%2F..%2Fpgdata.json", "%2e%2e/storage/product-images/x", "..", "%2e%2e%5c%2e%2e%5cpgdata.json"];
    for (const attempt of reads) {
      const res = await demoFetch(`${BASE_URL}/storage/v1/object/public/product-images/${attempt}`);
      expect(res.status, attempt).toBeGreaterThanOrEqual(400);
      expect(res.status, attempt).toBeLessThan(500);
    }
    const bucketTraversal = await demoFetch(`${BASE_URL}/storage/v1/object/public/..%2Fpgdata/x.png`);
    expect(bucketTraversal.status).toBeGreaterThanOrEqual(400);

    // URL parsing already folds "." / ".." segments; literal ones (raw HTTP clients) hit the key validator.
    const unsafeKeys = [["."], [".."], ["a", "..", "b.png"], ["a", ".", "b.png"], ["/etc"], ["a\\b"], [""], ["nul"], ["x:y.png"], ["a\u0000b"]];
    for (const key of unsafeKeys) {
      expect(() => validateObjectKey(key), JSON.stringify(key)).toThrow();
    }
    expect(validateObjectKey(["products", "naranja", "2026-12-16 foto (1).png"])).toHaveLength(3);

    // Nothing escaped: the data dir contains only what the backend itself created.
    expect(readdirSync(env.dataDir).sort()).toEqual(["open-by.pid", "pgdata", "schema.sha256", "storage"]);
    expect(existsSync(path.join(env.dataDir, "secret.png"))).toBe(false);
  });

  it("requires a key for anything but public and signed reads", async () => {
    const noKey = await demoFetch(`${BASE_URL}/storage/v1/object/product-images/x.png`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: PNG,
    });
    expect(noKey.status).toBe(401);
    const anonUpload = await rawRequest("storage/v1/object/product-images/anon.png", { method: "POST", headers: { "Content-Type": "image/png" }, body: PNG }, DEMO_ANON_KEY);
    expect(anonUpload.status).toBe(403);
    const wrongKey = await rawRequest("storage/v1/bucket", {}, "wrong-key");
    expect(wrongKey.status).toBe(401);
  });
});
