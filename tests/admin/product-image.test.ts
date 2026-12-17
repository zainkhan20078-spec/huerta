import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { resolveProductImageUrl } from "@/lib/admin/product-image";

/** The real supabase-js getPublicUrl (pure string building, no network). */
const publicUrlFor = (supabaseUrl: string) => {
  const bucket = createClient(supabaseUrl, "test-key").storage.from("product-images");
  return (path: string) => bucket.getPublicUrl(path).data.publicUrl;
};

describe("resolveProductImageUrl (confirmUnloading: the only product-image URL validator)", () => {
  const hosted = publicUrlFor("https://abc.supabase.co");
  const demo = publicUrlFor("http://localhost:3100/api/demo-supabase");
  const local = publicUrlFor("http://127.0.0.1:54321");
  const own = "https://abc.supabase.co/storage/v1/object/public/product-images/products/7d0c/9f1e.webp";

  it("accepts the public URL our storage client produced: hosted, local or behind a base path", () => {
    expect(resolveProductImageUrl(own, hosted)).toBe(own);
    const demoUrl = "http://localhost:3100/api/demo-supabase/storage/v1/object/public/product-images/products/unassigned/a-b_c.webp";
    expect(resolveProductImageUrl(demoUrl, demo)).toBe(demoUrl);
    const localUrl = "http://127.0.0.1:54321/storage/v1/object/public/product-images/x.webp";
    expect(resolveProductImageUrl(localUrl, local)).toBe(localUrl);
  });

  it("accepts a storage ref and stores the canonical public URL", () => {
    expect(resolveProductImageUrl("product-images/products/7d0c/9f1e.webp", hosted)).toBe(own);
  });

  it("rejects other projects, buckets, hosts, credentials, query strings, traversal and odd paths", () => {
    const rejected = [
      "https://evil.supabase.co/storage/v1/object/public/product-images/products/x.webp",
      "https://abc.supabase.co/storage/v1/object/public/unloading-photos/2026/12/16/x.jpg",
      "https://abc.supabase.co/storage/v1/object/sign/product-images/x.webp",
      "https://abc.supabase.co.evil.com/storage/v1/object/public/product-images/x.webp",
      "https://user:pw@abc.supabase.co/storage/v1/object/public/product-images/x.webp",
      "http://abc.supabase.co/storage/v1/object/public/product-images/x.webp",
      "https://abc.supabase.co/storage/v1/object/public/product-images/",
      "https://abc.supabase.co/storage/v1/object/public/product-images/x.webp?download=1",
      "https://abc.supabase.co/storage/v1/object/public/product-images/x.webp#frag",
      "https://abc.supabase.co/storage/v1/object/public/product-images/../unloading-photos/x.jpg",
      "https://abc.supabase.co/storage/v1/object/public/product-images/a//b.webp",
      "https://abc.supabase.co/storage/v1/object/public/product-images/.hidden",
      "https://abc.supabase.co/storage/v1/object/public/product-images/a%2F..%2Fb",
      "https://abc.supabase.co/storage/v1/object/public/product-images/a/%2E%2E/b",
      "product-images/../x.webp",
      "product-images//x.webp",
      "unloading-photos/x.jpg",
      "/storage/v1/object/public/product-images/x.webp",
      "javascript:alert(1)",
      "",
      `product-images/${"a".repeat(513)}`,
    ];
    for (const raw of rejected) expect(resolveProductImageUrl(raw, hosted), raw).toBeNull();
    // The hosted URL is foreign to the demo deployment and vice versa.
    expect(resolveProductImageUrl(own, demo)).toBeNull();
  });
});
