import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { isDemoBuild } from "./src/lib/public-demo/flag.mjs";

/**
 * Cache Components / Partial Prefetching are intentionally OFF: every screen in
 * this app (POS, admin, API) is per-request, session-gated and realtime, so the
 * classic dynamic rendering model is the right fit and avoids prerender
 * "uncached data outside <Suspense>" failures on cookie reads.
 */

/** Is this the public demo (docs/PUBLIC_DEMO.md)? Decided here, once, for the whole build. */
const isPublicDemo = isDemoBuild(process.env);

/**
 * Values written into the code in place of process.env.X. For a shop, PUBLIC_DEMO becomes "" and
 * the demo is left out of the build. For the demo, a Supabase address or key the project may
 * hold is replaced by nothing.
 */
const inlinedEnv: Record<string, string> = isPublicDemo
  ? {
      PUBLIC_DEMO: "1",
      // Made by scripts/build-public-demo.mjs, the first half of `npm run build`.
      PUBLIC_DEMO_SECRET: readFileSync(path.join(process.cwd(), ".public-demo/secret"), "utf8"),
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    }
  : { PUBLIC_DEMO: "" };

/**
 * Vercel packs each function itself. Anywhere else the demo's packed files become a folder that
 * runs on its own, which is what the demo's tests run (playwright.demo.config.ts).
 */
const isPackedDemo = isPublicDemo && !process.env.VERCEL;

/** PGlite's files as the public demo runs them: the engine, not its extensions. */
const PGLITE_FILES = "node_modules/@electric-sql/pglite/dist/*.{js,wasm,data}";

/**
 * The one Supabase project of this deployment: NEXT_PUBLIC_SUPABASE_URL as it is when this
 * file loads (at build time on Vercel). null when unset or invalid, e.g. in the CI build, and
 * in the public demo.
 */
const supabaseUrl = ((): URL | null => {
  if (isPublicDemo) return null;
  try {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
    return raw ? new URL(raw) : null;
  } catch {
    return null;
  }
})();

const isDev = process.env.NODE_ENV === "development";

/** wss://<host> for an https project (ws://<host> for a local http one): the Realtime websocket. */
function websocketOrigin(url: URL): string {
  return `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`;
}

/**
 * Content-Security-Policy, the "Without Nonces" variant of
 * node_modules/next/dist/docs/app/guides/content-security-policy.md: Next's inline bootstrap
 * scripts need 'unsafe-inline' unless the proxy stamps a nonce on every page.
 *
 * The browser only talks to this origin and to the Supabase project (product photos and
 * signed scan URLs over https, Realtime over wss). Development adds 'unsafe-eval', which
 * React uses there to rebuild server error stacks.
 *
 * It is sent as Report-Only: a violation is printed in the browser console
 * ("[Report Only] Refused to …") and nothing is blocked. docs/OPERATIONS.md §7 explains how to
 * switch to enforcement. frame-ancestors is left out because browsers ignore it in a
 * report-only policy; X-Frame-Options: DENY below already forbids framing.
 */
const CSP_HEADER = "Content-Security-Policy-Report-Only";

function contentSecurityPolicy(): string {
  const supabase = supabaseUrl ? [supabaseUrl.origin] : [];
  const realtime = supabaseUrl ? [websocketOrigin(supabaseUrl)] : [];
  return [
    "default-src 'self'",
    ["script-src 'self' 'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : [])].join(" "),
    "style-src 'self' 'unsafe-inline'",
    ["img-src 'self' blob: data:", ...supabase].join(" "),
    ["connect-src 'self'", ...supabase, ...realtime].join(" "),
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

const nextConfig: NextConfig = {
  env: inlinedEnv,
  ...(isPackedDemo ? { output: "standalone" as const } : {}),
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["sharp", "@electric-sql/pglite"],
  // PGlite (a ~27 MB devDependency) runs in the local demo and in the public demo, never in a real
  // shop: keep it out of a shop's functions, with any demo data a previous build left behind.
  // "**/" also covers the .next/node_modules link Turbopack makes for external packages.
  // scripts/check-build.mjs checks the result.
  outputFileTracingExcludes: {
    "/*": isPublicDemo ? ["**/@electric-sql/pglite/dist/**/*.{map,cjs,cts,tar.gz}"] : ["**/node_modules/@electric-sql/**", ".public-demo/**"],
  },
  // A real shop opens photos of crates: that function needs every native part of the picture library.
  // Next leaves some out (on Windows its two DLLs), and then the whole route fails.
  outputFileTracingIncludes: isPublicDemo
    ? { "/*": [".public-demo/shop.tar.gz", ".public-demo/first-screens.json", ".public-demo/days/*", PGLITE_FILES] }
    : { "/api/ai/analyze-crate-photo": ["node_modules/@img/sharp-*/**/*"] },
  experimental: {
    serverActions: {
      // Manual-item and publish payloads are small JSON; images never go through actions.
      bodySizeLimit: "1mb",
    },
    // A saved switch renews every page (src/app/admin/ajustes/actions.ts), the few prerendered ones too, and
    // Next keeps their new copies on disk. On Vercel it does not: there the disk is read-only.
    ...(isPackedDemo ? { isrFlushToDisk: false } : {}),
  },
  images: {
    // /_next/image is public, so only OUR project's public product-images bucket is allowed
    // (a *.supabase.co wildcard would make this deployment a free image proxy for any project).
    // A plain-http project (local Supabase, the demo backend) gets no pattern: its photos render unoptimized.
    // Keep in sync with isOptimizableProductImage (src/lib/images.ts); tests/auth/image-allowlist.test.ts checks it.
    remotePatterns:
      supabaseUrl?.protocol === "https:"
        ? [
            {
              protocol: "https",
              hostname: supabaseUrl.hostname,
              port: supabaseUrl.port,
              pathname: "/storage/v1/object/public/product-images/**",
              search: "",
            },
          ]
        : [],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // Says to a device's worker that this release looks after its stored pages (src/lib/offline-pages/worker.ts, RELEASE_HEADER).
          { key: "x-huerta-copies", value: "1" },
          // Web Serial is needed by the POS scale; camera by the unloading screen.
          { key: "Permissions-Policy", value: "serial=(self), camera=(self), microphone=(), geolocation=()" },
          { key: CSP_HEADER, value: contentSecurityPolicy() },
        ],
      },
    ];
  },
};

export default nextConfig;
