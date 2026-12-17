import { matchRemotePattern } from "next/dist/shared/lib/match-remote-pattern";
import type { NextConfig } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isOptimizableProductImage, isSafeImageSrc } from "@/lib/images";

/**
 * /_next/image is unauthenticated: only this deployment's public product-images bucket may
 * be optimized (otherwise any *.supabase.co project could use the deployment as an image proxy).
 * isOptimizableProductImage must accept exactly what next.config.ts remotePatterns accepts:
 * a URL it accepts and the server refuses breaks the photo with a 400.
 */

const HOST = "abc123.supabase.co";
const BASE = `https://${HOST}`;
const OWN = `${BASE}/storage/v1/object/public/product-images/products/manzana/1.webp`;

/** Refused by the helper AND by the server-side remotePatterns. */
const FOREIGN = [
  "https://attacker.supabase.co/storage/v1/object/public/product-images/products/x.webp",
  "https://attacker.supabase.co/storage/v1/object/public/b/huge.png",
  `${BASE}/storage/v1/object/public/unloading-photos/2026/12/16/x.jpg`,
  `${BASE}/storage/v1/object/public/product-images/../invoices/x.png`,
  `${BASE}/storage/v1/object/public/product-images/%2e%2e/invoices/x.png`,
  `${BASE}/storage/v1/object/sign/product-images/x.webp`,
  `${BASE}/storage/v1/object/public/product-images/x.webp?w=4000`,
  `${BASE}:8443/storage/v1/object/public/product-images/x.webp`,
  `http://${HOST}/storage/v1/object/public/product-images/x.webp`,
  `https://${HOST}.evil.example/storage/v1/object/public/product-images/x.webp`,
  "https://cdn.example.com/a.jpg",
  "//evil.example/a.jpg",
  "blob:http://localhost/123",
  "not a url",
];
/** Our own host and harmless for the server, but the helper is stricter and renders them unoptimized. */
const HELPER_ONLY = [`${BASE}/storage/v1/object/public/product-images/`, `https://user:pw@${HOST}/storage/v1/object/public/product-images/x.webp`];
/** Same-origin paths are local images, not remote patterns: rendered unoptimized. */
const LOCAL = ["/img/manzana.jpg"];

async function loadConfig(env: Record<string, string | undefined>): Promise<NextConfig> {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const mod: { default: NextConfig } = await import("../../next.config");
  return mod.default;
}

function remotePatterns(config: NextConfig) {
  return (config.images?.remotePatterns ?? []).map((p) => (p instanceof URL ? { protocol: p.protocol, hostname: p.hostname, pathname: p.pathname } : p));
}

/** Next's own matcher over the config's remotePatterns, i.e. what /_next/image would accept. */
function serverAllows(config: NextConfig, src: string): boolean {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  return (config.images?.remotePatterns ?? []).some((p) => matchRemotePattern(p, url));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("isOptimizableProductImage", () => {
  it("accepts only public product-images objects of NEXT_PUBLIC_SUPABASE_URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", BASE);
    expect(isOptimizableProductImage(OWN)).toBe(true);
    for (const src of [...FOREIGN, ...HELPER_ONLY, ...LOCAL]) expect(isOptimizableProductImage(src), src).toBe(false);
  });

  it("reads NEXT_PUBLIC_SUPABASE_URL at call time and refuses when it is missing or invalid", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://other.supabase.co");
    expect(isOptimizableProductImage(OWN)).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "not a url");
    expect(isOptimizableProductImage(OWN)).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);
    expect(isOptimizableProductImage(OWN)).toBe(false);
  });

  it("never optimizes plain-http projects (local supabase, demo) and honours a custom port", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    expect(isOptimizableProductImage("http://127.0.0.1:54321/storage/v1/object/public/product-images/x.webp")).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.es:8443");
    expect(isOptimizableProductImage("https://db.example.es:8443/storage/v1/object/public/product-images/x.webp")).toBe(true);
    expect(isOptimizableProductImage("https://db.example.es/storage/v1/object/public/product-images/x.webp")).toBe(false);
  });
});

describe("isSafeImageSrc", () => {
  it("allows http(s) URLs and same-origin paths only", () => {
    for (const src of [OWN, "http://localhost:3100/api/demo-supabase/storage/v1/object/public/product-images/x.webp", "/img/a.jpg"]) expect(isSafeImageSrc(src), src).toBe(true);
    for (const src of [null, undefined, "", "//evil.example/a.jpg", "javascript:alert(1)", "data:image/png;base64,AAAA", "blob:http://localhost/123", "not a url"]) {
      expect(isSafeImageSrc(src), String(src)).toBe(false);
    }
  });
});

describe("next.config.ts images.remotePatterns", () => {
  it("allows exactly the configured project's public product-images bucket (no wildcard)", async () => {
    const config = await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: BASE });
    expect(remotePatterns(config)).toEqual([
      { protocol: "https", hostname: HOST, port: "", pathname: "/storage/v1/object/public/product-images/**", search: "" },
    ]);
  });

  it("agrees with isOptimizableProductImage (Next's own matcher)", async () => {
    const config = await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: BASE });
    // Whatever the helper optimizes, the server must accept (otherwise the image 400s)...
    expect(isOptimizableProductImage(OWN)).toBe(true);
    expect(serverAllows(config, OWN)).toBe(true);
    // ...and the server refuses every other project, bucket, scheme, port and query.
    for (const src of FOREIGN) expect(serverAllows(config, src), src).toBe(false);
  });

  it("agrees on a custom port", async () => {
    const custom = "https://db.example.es:8443";
    const config = await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: custom });
    expect(remotePatterns(config)).toEqual([
      { protocol: "https", hostname: "db.example.es", port: "8443", pathname: "/storage/v1/object/public/product-images/**", search: "" },
    ]);
    const src = `${custom}/storage/v1/object/public/product-images/x.webp`;
    expect(isOptimizableProductImage(src)).toBe(true);
    expect(serverAllows(config, src)).toBe(true);
    expect(serverAllows(config, "https://db.example.es/storage/v1/object/public/product-images/x.webp")).toBe(false);
  });

  it("emits no Supabase pattern when the URL is missing, invalid or plain http", async () => {
    expect(remotePatterns(await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: undefined }))).toEqual([]);
    expect(remotePatterns(await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: "nope" }))).toEqual([]);
    expect(remotePatterns(await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" }))).toEqual([]);
  });

  it("adds nothing for the demo backend: both sides leave its plain-http photos unoptimized", async () => {
    const demo = "http://localhost:3100/api/demo-supabase";
    const photo = `${demo}/storage/v1/object/public/product-images/x.webp`;
    const config = await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: demo, DEMO_MODE: "1", NODE_ENV: "development" });
    expect(remotePatterns(config)).toEqual([]);
    expect(config.images).not.toHaveProperty("dangerouslyAllowLocalIP");
    expect(isOptimizableProductImage(photo)).toBe(false);
    expect(serverAllows(config, photo)).toBe(false);
  });
});
